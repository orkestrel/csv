import type { ContractInterface } from '@orkestrel/contract'
import type {
	Columns,
	CSVInterface,
	CSVParserInterface,
	CSVParserOptions,
	CSVRow,
	CSVTable,
	CSVWriterInterface,
	ParseOptions,
	RenderOptions,
} from './types.js'
import { createContract, objectShape } from '@orkestrel/contract'
import { CSV } from './CSV.js'
import { CSVParser } from './CSVParser.js'
import { CSVWriter } from './CSVWriter.js'

/**
 * Creates a working {@link CSVInterface} from a CSV string or an
 * already-parsed {@link CSVTable}.
 *
 * @remarks
 * Given a `string`, runs the parser to build the {@link CSVTable} — a
 * malformed record is collected into `errors` unless `options.strict` is set,
 * in which case a {@link CSVError} is thrown immediately; an invalid
 * `options` value throws a {@link CSVError} with code `INVALID_OPTION`. Given
 * a {@link CSVTable}, the table is adopted AS-IS and is NOT re-validated —
 * `errors` is empty in that case.
 *
 * @param input - A CSV string to parse, or an already-parsed {@link CSVTable}
 * @param options - See {@link ParseOptions}
 * @returns A working {@link CSVInterface}
 *
 * @example Parse and query
 * ```ts
 * import { createCSV } from '@orkestrel/csv'
 *
 * const csv = createCSV('name,age\nAda,36\nGrace,85', { infer: true })
 * csv.table // { columns: ['name', 'age'], rows: [{ name: 'Ada', age: 36 }, { name: 'Grace', age: 85 }] }
 *
 * const ada = csv.find((row) => row.name === 'Ada') // CSVRow | undefined
 * const adults = csv.filter((row) => Number(row.age) >= 40) // readonly CSVRow[]
 * ```
 */
export function createCSV(input: string | CSVTable, options?: ParseOptions): CSVInterface {
	return new CSV(input, options)
}

/**
 * Compiles a {@link Columns} map into a {@link ContractInterface} for a
 * {@link CSVRow} — a guard, coercing parser, JSON Schema, and seeded generator
 * from one shape declaration.
 *
 * @remarks
 * The bridge for typed export/import interop with `@orkestrel/database`
 * (never imported here) — the returned contract's `schema` is structurally
 * identical to what {@link CSVInterface.export}'s `TableExport.schema`
 * produces for the same `columns`.
 *
 * @param columns - The column name → value-shape map to compile
 * @returns A `CSVRow` contract bundling `schema` / `is` / `parse` / `explain` / `audit` / `generate`
 *
 * @example
 * ```ts
 * import { columnTypeShape, createTableContract } from '@orkestrel/csv'
 *
 * const contract = createTableContract({ id: columnTypeShape('integer') })
 * contract.is({ id: 1 }) // true
 * ```
 */
export function createTableContract(columns: Columns): ContractInterface<CSVRow> {
	return createContract(objectShape(columns))
}

/**
 * Creates an isolated streaming {@link CSVParserInterface} handle.
 *
 * @param options - Streaming parser configuration
 * @returns A stateful {@link CSVParserInterface} starting in empty state
 * @throws {CSVError} Thrown when `options` fails validation.
 *
 * @example Stream CSV chunks incrementally
 * ```ts
 * import { createCSVParser } from '@orkestrel/csv'
 *
 * const parser = createCSVParser()
 * parser.parse('name,age\nAda,') // []
 * parser.parse('36\n') // [{ name: 'Ada', age: '36' }]
 * parser.flush() // []
 * parser.clear() // reset buffered state for a fresh stream
 * ```
 */
export function createCSVParser(options?: CSVParserOptions): CSVParserInterface {
	return new CSVParser(options)
}

/**
 * Creates an isolated stateful {@link CSVWriterInterface} handle.
 *
 * @param options - Render configuration
 * @returns A stateful {@link CSVWriterInterface} starting before first-batch emission
 * @throws {CSVError} Thrown when `options` fails validation.
 *
 * @example Write CSV batches incrementally
 * ```ts
 * import { createCSVWriter } from '@orkestrel/csv'
 *
 * const writer = createCSVWriter()
 * writer.write([{ name: 'Ada', age: 36 }]) // 'name,age\r\nAda,36\r\n'
 * writer.clear() // reset header and BOM emission state
 * ```
 */
export function createCSVWriter(options?: RenderOptions): CSVWriterInterface {
	return new CSVWriter(options)
}
