import type {
	CSVInterface,
	CSVParseResult,
	CSVTable,
	ExportOptions,
	ParseOptions,
	CSVRow,
	TableExport,
} from './types.js'
import { createContract, isString, objectShape } from '@orkestrel/contract'
import { CSVError } from './errors.js'
import { parseCSV } from './parsers.js'
import { deriveShapes } from './shapers.js'

/**
 * Wraps a typed {@link CSVTable} with the query (`find` / `filter` /
 * `reduce`), rewrite (`map`), streaming, and export operations
 * {@link CSVInterface} declares.
 *
 * @remarks
 * - **Construction.** Given a `string`, the constructor runs {@link parseCSV}
 *   to build the {@link CSVTable}. Given a {@link CSVTable}, the table is
 *   adopted AS-IS and is NOT re-validated — a caller adopting an untrusted
 *   value must gate it with a guard first; `errors` is empty in that case.
 * - **Immutable.** {@link map} never mutates the stored table — it returns a
 *   NEW {@link CSV} instance. **Traversal order.** `find` / `filter` /
 *   `reduce` iterate `rows` in table order.
 *
 * @example
 * ```ts
 * import { CSV } from '@orkestrel/csv'
 *
 * const csv = new CSV('a,b\n1,2\n3,4', { infer: true })
 * const doubled = csv.map((row) => ({ ...row, a: Number(row.a) * 2 }))
 * doubled.rows // [{ a: 2, b: 2 }, { a: 6, b: 4 }]
 * ```
 */
export class CSV implements CSVInterface {
	#result: CSVParseResult

	constructor(input: string | CSVTable, options?: ParseOptions) {
		this.#result = isString(input) ? parseCSV(input, options) : { table: input, errors: [] }
	}

	/** Returns the stored {@link CSVTable} (columns + rows). */
	get table(): CSVTable {
		return this.#result.table
	}

	/** Returns the parsed rows, in table order (same as `table.rows`). */
	get rows(): readonly CSVRow[] {
		return this.#result.table.rows
	}

	/** Returns the errors collected while parsing (capped at `MAX_ERRORS`). */
	get errors(): readonly CSVError[] {
		return this.#result.errors
	}

	/**
	 * Finds the first row matching `predicate`.
	 *
	 * @param predicate - Tested against each row (and its index), in table order
	 * @returns The first matching row, or `undefined`
	 *
	 * @example
	 * ```ts
	 * csv.find((row) => row.id === '1')
	 * ```
	 */
	find(predicate: (row: CSVRow, index: number) => boolean): CSVRow | undefined {
		return this.#result.table.rows.find(predicate)
	}

	/**
	 * Collects every row matching `predicate`.
	 *
	 * @param predicate - Tested against each row (and its index), in table order
	 * @returns A new array of every matching row
	 *
	 * @example
	 * ```ts
	 * csv.filter((row) => Number(row.age) >= 18)
	 * ```
	 */
	filter(predicate: (row: CSVRow, index: number) => boolean): readonly CSVRow[] {
		return this.#result.table.rows.filter(predicate)
	}

	/**
	 * Rewrites every row (copy-on-write) and returns a new {@link CSVInterface}.
	 *
	 * @param rewrite - Produces the replacement row for each row (and its index)
	 * @returns A new {@link CSV} wrapping the same columns and the rewritten
	 * rows; the original instance is never mutated
	 * @remarks The returned instance carries the SAME `errors` as this
	 * instance — they describe the source parse, which `map` does not repeat
	 *
	 * @example
	 * ```ts
	 * const upper = csv.map((row) => ({ ...row, name: String(row.name).toUpperCase() }))
	 * ```
	 */
	map(rewrite: (row: CSVRow, index: number) => CSVRow): CSVInterface {
		const table: CSVTable = {
			columns: this.#result.table.columns,
			rows: this.#result.table.rows.map(rewrite),
		}
		const csv = new CSV(table)
		csv.#carry(this.#result.errors)
		return csv
	}

	/**
	 * Folds the rows, in table order, into an accumulator.
	 *
	 * @param callback - Combines the accumulator with each row (and its index)
	 * @param initial - The starting accumulator value
	 * @returns The final accumulator
	 *
	 * @example
	 * ```ts
	 * const total = csv.reduce((sum, row) => sum + Number(row.amount), 0)
	 * ```
	 */
	reduce<T>(callback: (accumulator: T, row: CSVRow, index: number) => T, initial: T): T {
		return this.#result.table.rows.reduce(callback, initial)
	}

	/**
	 * Returns a web-standard {@link ReadableStream} over the table's rows
	 * (source order) — a fresh, pull-based source per call.
	 *
	 * @returns A `ReadableStream<CSVRow>` that enqueues one row per `pull`
	 *
	 * @example
	 * ```ts
	 * const reader = csv.stream().getReader()
	 * for (let result = await reader.read(); !result.done; result = await reader.read()) {
	 * 	console.log(result.value) // one CSVRow
	 * }
	 * ```
	 */
	stream(): ReadableStream<CSVRow> {
		const rows = this.#result.table.rows
		const iterator = rows.values()
		return new ReadableStream<CSVRow>({
			pull(controller) {
				for (const row of iterator) {
					if (row !== undefined) {
						controller.enqueue(row)
						return
					}
				}
				controller.close()
			},
		})
	}

	/**
	 * Returns the stored {@link CSVTable} — the JSON-serializable projection.
	 *
	 * @returns The `{ columns, rows }` table
	 * @remarks `JSON.stringify(csv)` therefore emits `{ columns, rows }` — the
	 * interop seam shared structurally with `@orkestrel/database`
	 *
	 * @example
	 * ```ts
	 * JSON.stringify(csv) // '{"columns":["a"],"rows":[{"a":"1"}]}'
	 * ```
	 */
	toJSON(): CSVTable {
		return this.#result.table
	}

	/**
	 * Produces a portable {@link TableExport} for moving this CSV's schema
	 * elsewhere.
	 *
	 * @param options - See {@link ExportOptions}
	 * @returns The `{ key, columns, schema }` export
	 * @throws {CSVError} Thrown when the resolved key is not one of
	 * `table.columns` (including the empty-table case), with code `'INVALID_OPTION'`
	 *
	 * @example
	 * ```ts
	 * csv.export().schema // a JSON Schema describing every column
	 * ```
	 */
	export(options?: ExportOptions): TableExport {
		const key = options?.key ?? this.#result.table.columns[0]
		if (key === undefined || !this.#result.table.columns.includes(key))
			throw new CSVError(`export key '${String(key)}' is not one of the table's columns`, {
				code: 'INVALID_OPTION',
			})
		const columns = options?.columns ?? deriveShapes(this.#result.table)
		const schema = createContract(objectShape(columns)).schema
		return { key, columns, schema }
	}

	// Carries the source parse's errors onto a copy-on-write map() result -
	// a fresh CSV built from a plain CSVTable otherwise adopts an empty
	// errors list, because the source parse is not repeated.
	#carry(errors: readonly CSVError[]): void {
		this.#result = { table: this.#result.table, errors }
	}
}
