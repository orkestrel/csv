import type { CSVRow, CSVWriterInterface, RenderOptions, ResolvedRenderOptions } from './types.js'
import { BOM } from '@orkestrel/codec'
import {
	arrayOf,
	attempt,
	defaultOption,
	isArray,
	isBoolean,
	isRecord,
	isSafeInteger,
	isString,
	literalOf,
	optionalOption,
	pickDefined,
	resolveOptions,
} from '@orkestrel/contract'
import { DEFAULT_RENDER_OPTIONS } from './constants.js'
import { CSVError } from './errors.js'
import {
	assertValidSeparators,
	buildHeaderCSVRow,
	deriveColumns,
	quoteStyleToPolicy,
	refuseCSVOption,
	renderRecord,
} from './helpers.js'
import { isCSVEscapeStyle } from './validators.js'

/**
 * Serializes {@link CSVRow} batches incrementally, implementing {@link CSVWriterInterface}.
 *
 * @remarks
 * Emits any configured leading UTF-8 `BOM` and header line on the first non-empty
 * `write(rows)` batch, resolves columns from `options.columns` or the first non-empty batch
 * using {@link deriveColumns}, and terminates every emitted record with `options.newline` so
 * concatenated chunks decode directly through {@link CSVParser}. Failures validating or
 * reading rows throw `CSVError` with code `'INVALID_OPTION'` without mutating `#columns` or
 * `#started`. `clear()` resets header/BOM emission state while restoring any configured
 * `options.columns`.
 *
 * @example
 * ```ts
 * import { CSVWriter } from '@orkestrel/csv'
 *
 * const writer = new CSVWriter()
 * writer.write([{ a: 1, b: 'x' }]) // 'a,b\r\n1,x\r\n'
 * writer.write([{ a: 2, b: 'y' }]) // '2,y\r\n'
 * ```
 */
export class CSVWriter implements CSVWriterInterface {
	readonly #options: ResolvedRenderOptions
	readonly #quote: (field: string, options: ResolvedRenderOptions) => string
	readonly #configuredColumns: readonly string[] | undefined
	#columns: readonly string[]
	#started = false

	/**
	 * Creates a stateful CSV writer with validated dialect, quoting, header, and
	 * sanitization options.
	 *
	 * @param options - Render configuration shared with {@link renderCSV}
	 * @throws {CSVError} Thrown when any option fails validation.
	 */
	constructor(options?: RenderOptions) {
		const resolved = resolveOptions(
			options,
			{
				delimiter: defaultOption(isString, DEFAULT_RENDER_OPTIONS.delimiter),
				quote: defaultOption(isString, DEFAULT_RENDER_OPTIONS.quote),
				escape: defaultOption(isCSVEscapeStyle, DEFAULT_RENDER_OPTIONS.escape),
				newline: defaultOption(literalOf('\n', '\r\n'), DEFAULT_RENDER_OPTIONS.newline),
				header: defaultOption(isBoolean, DEFAULT_RENDER_OPTIONS.header),
				columns: optionalOption(arrayOf(isString)),
				quotes: defaultOption(
					literalOf('minimal', 'always', 'nonnumeric'),
					DEFAULT_RENDER_OPTIONS.quotes,
				),
				blank: defaultOption(isString, DEFAULT_RENDER_OPTIONS.blank),
				sanitize: defaultOption(isBoolean, DEFAULT_RENDER_OPTIONS.sanitize),
				bom: defaultOption(isBoolean, DEFAULT_RENDER_OPTIONS.bom),
			},
			{
				door: 'CSVWriter',
				refuse: (fault) => refuseCSVOption(fault, 'CSVWriter'),
			},
		)

		assertValidSeparators(resolved.delimiter, resolved.quote)
		this.#options = {
			delimiter: resolved.delimiter,
			quote: resolved.quote,
			escape: resolved.escape,
			newline: resolved.newline,
			header: resolved.header,
			...pickDefined({
				columns: resolved.columns === undefined ? undefined : [...resolved.columns],
			}),
			quotes: resolved.quotes,
			blank: resolved.blank,
			sanitize: resolved.sanitize,
			bom: resolved.bom,
		}
		this.#quote = quoteStyleToPolicy(this.#options.quotes)
		this.#configuredColumns = this.#options.columns
		this.#columns = this.#configuredColumns ?? []
	}

	/** Holds the active output column order, resolved from options or the first non-empty batch. */
	get columns(): readonly string[] {
		return [...this.#columns]
	}

	/**
	 * Serializes `rows` to CSV text, emitting any configured BOM and header line on the first
	 * non-empty batch, fixing inferred columns on that batch, and ending every record with `newline`.
	 *
	 * @throws {CSVError} Thrown when `rows` is not an array or contains sparse slots, non-record
	 * entries, proxy-trap faults (`length`, `ownKeys`, slot getters), or throwing cell getters,
	 * with code `'INVALID_OPTION'` and without mutating writer state.
	 */
	write(rows: readonly CSVRow[]): string {
		const lengthOutcome = attempt(() => (isArray(rows) ? rows.length : undefined))
		if (
			!lengthOutcome.success ||
			!isSafeInteger(lengthOutcome.value) ||
			lengthOutcome.value < 0 ||
			lengthOutcome.value >= 2 ** 32
		) {
			throw new CSVError('CSV rows must be an array of plain objects', {
				code: 'INVALID_OPTION',
				...(lengthOutcome.success ? {} : { cause: lengthOutcome.error }),
			})
		}
		if (lengthOutcome.value === 0) return ''

		const validatedRows = Array.from({ length: lengthOutcome.value }, (_, index) => {
			const rowOutcome = attempt(() => {
				if (!Object.hasOwn(rows, index)) return undefined
				const row = rows[index]
				return isRecord(row) ? row : undefined
			})
			if (!rowOutcome.success || rowOutcome.value === undefined) {
				throw new CSVError('CSV row must be a plain object', {
					code: 'INVALID_OPTION',
					context: { index },
					...(rowOutcome.success ? {} : { cause: rowOutcome.error }),
				})
			}
			return rowOutcome.value
		})

		const prependBOM = !this.#started && this.#options.bom
		const nextColumns =
			!this.#started && this.#configuredColumns === undefined
				? this.#resolveColumns(validatedRows)
				: this.#columns
		const headerLines =
			!this.#started && this.#options.header
				? [renderRecord(buildHeaderCSVRow(nextColumns), nextColumns, this.#options, this.#quote)]
				: []
		const rowLines = validatedRows.map((row, index) => {
			const rendered = attempt(() => renderRecord(row, nextColumns, this.#options, this.#quote))
			if (!rendered.success) {
				throw new CSVError('CSV row could not be serialized', {
					code: 'INVALID_OPTION',
					context: { index },
					cause: rendered.error,
				})
			}
			return rendered.value
		})

		this.#columns = nextColumns
		this.#started = true
		const body = `${[...headerLines, ...rowLines].join(this.#options.newline)}${this.#options.newline}`
		return prependBOM ? `${BOM}${body}` : body
	}

	/** Resets header/BOM emission state and inferred columns for a fresh output stream. */
	clear(): void {
		this.#started = false
		this.#columns = this.#configuredColumns ?? []
	}

	#resolveColumns(rows: readonly CSVRow[]): readonly string[] {
		const columnsOutcome = attempt(() => deriveColumns(rows))
		if (!columnsOutcome.success) {
			throw new CSVError('CSV columns could not be derived from rows', {
				code: 'INVALID_OPTION',
				cause: columnsOutcome.error,
			})
		}
		return columnsOutcome.value
	}
}
