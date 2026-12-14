import type { ContractShape, JSONSchema } from '@orkestrel/contract'
import type { CSVError } from './errors.js'

// The cross-environment CSV surface - a parser + renderer over a plain typed
// `CSVTable`. Structurally interoperable with `@orkestrel/database` (a table's
// `Columns` map, its `TableDefinition` shape) without ever importing that
// package; this file re-derives the equivalent shapes locally so both packages
// stay independent and portable. Types are the source of truth.

/**
 * Represents a CSV row — a plain record of column values keyed by column name.
 *
 * @example
 * ```ts
 * import type { CSVRow } from '@orkestrel/csv'
 *
 * const row: CSVRow = { name: 'Ada', age: 36 }
 * ```
 */
export type CSVRow = Record<string, unknown>

/**
 * Represents a parsed CSV table — the typed rows plus the column order they
 * were parsed (or declared) in.
 *
 * @example
 * ```ts
 * import type { CSVTable } from '@orkestrel/csv'
 *
 * const table: CSVTable = { columns: ['name'], rows: [{ name: 'Ada' }] }
 * ```
 */
export interface CSVTable {
	/** Holds the column names, in order. */
	readonly columns: readonly string[]
	/** Holds the parsed rows, in source order. */
	readonly rows: readonly CSVRow[]
}

/**
 * Represents one raw parsed field — the value exactly as it appeared in a
 * record, before type inference or column mapping, plus whether it was quoted
 * in the source.
 *
 * @remarks
 * `quoted` distinguishes a field that was empty because it was written `""`
 * from one that was empty because nothing was written at all — a distinction
 * type inference and the `'nonnumeric'` quote policy both depend on.
 *
 * @example
 * ```ts
 * import type { RawField } from '@orkestrel/csv'
 *
 * const field: RawField = { value: 'Ada', quoted: true }
 * ```
 */
export interface RawField {
	/** Holds the field's decoded text (quotes removed, escapes resolved). */
	readonly value: string
	/** Reports whether the field was wrapped in quotes in the source. */
	readonly quoted: boolean
}

/**
 * Represents a cursor position in a parsed source text — relative to the
 * input after byte-order-mark removal.
 *
 * @remarks
 * `offset` is a 0-based UTF-16 code-unit index; `line` is 1-based; `column`
 * is 1-based in UTF-16 code units.
 *
 * @example
 * ```ts
 * import type { Position } from '@orkestrel/csv'
 *
 * const position: Position = { offset: 0, line: 1, column: 1 }
 * ```
 */
export interface Position {
	/** Holds the 0-based UTF-16 code-unit offset. */
	readonly offset: number
	/** Holds the 1-based line. */
	readonly line: number
	/** Holds the 1-based column, in UTF-16 code units. */
	readonly column: number
}

/**
 * Represents one raw parsed record — its ordered {@link RawField}s plus where
 * the record begins in the source, before header mapping.
 *
 * @remarks
 * `start` lets table-building errors (ragged rows, header faults) point back
 * at the exact record that produced them.
 *
 * @example
 * ```ts
 * import type { RawRecord } from '@orkestrel/csv'
 *
 * const record: RawRecord = {
 * 	fields: [{ value: 'Ada', quoted: false }],
 * 	start: { offset: 0, line: 1, column: 1 },
 * }
 * ```
 */
export interface RawRecord {
	/** Holds the record's fields, in source order. */
	readonly fields: readonly RawField[]
	/** Holds the position the record starts at. */
	readonly start: Position
}

/**
 * Represents one scanned field — a single {@link RawField} the tokenizer
 * produced, the {@link Position} immediately after it, and any malformations
 * found while scanning it.
 *
 * @example
 * ```ts
 * import type { FieldScan } from '@orkestrel/csv'
 *
 * const scan: FieldScan = {
 * 	field: { value: 'Ada', quoted: false },
 * 	next: { offset: 3, line: 1, column: 4 },
 * 	errors: [],
 * }
 * ```
 */
export interface FieldScan {
	/** Holds the scanned field. */
	readonly field: RawField
	/** Holds the position immediately after the field. */
	readonly next: Position
	/** Lists the malformations found while scanning this field. */
	readonly errors: readonly CSVError[]
}

/**
 * Represents one scanned record — a single {@link RawRecord} the tokenizer
 * produced, the {@link Position} immediately after it, and any malformations
 * found while scanning it.
 *
 * @example
 * ```ts
 * import type { RecordScan } from '@orkestrel/csv'
 *
 * const scan: RecordScan = {
 * 	record: { fields: [{ value: 'Ada', quoted: false }], start: { offset: 0, line: 1, column: 1 } },
 * 	next: { offset: 3, line: 1, column: 4 },
 * 	errors: [],
 * }
 * ```
 */
export interface RecordScan {
	/** Holds the scanned record. */
	readonly record: RawRecord
	/** Holds the position immediately after the record. */
	readonly next: Position
	/** Lists the malformations found while scanning this record. */
	readonly errors: readonly CSVError[]
}

/**
 * Represents the result of resolving a header record — the disambiguated
 * column names, the remaining body records, and any header-related errors.
 *
 * @example
 * ```ts
 * import type { HeaderResult } from '@orkestrel/csv'
 *
 * const header: HeaderResult = { columns: ['name'], body: [], errors: [] }
 * ```
 */
export interface HeaderResult {
	/** Holds the disambiguated column names, in order. */
	readonly columns: readonly string[]
	/** Holds the records that make up the table body (the header record excluded). */
	readonly body: readonly RawRecord[]
	/**
	 * Lists the errors collected while resolving the header (`EMPTY_HEADER` /
	 * `DUPLICATE_HEADER`).
	 */
	readonly errors: readonly CSVError[]
}

/**
 * Represents the result of building one {@link RawRecord} into a typed
 * {@link CSVRow} — the row, the error that excluded it, or both when
 * `ParseOptions.ragged` is `'collect'`.
 *
 * @example
 * ```ts
 * import type { RowResult } from '@orkestrel/csv'
 *
 * const built: RowResult = { row: { name: 'Ada' } }
 * ```
 */
export interface RowResult {
	/** Holds the built row, when the record was kept. */
	readonly row?: CSVRow
	/** Holds the error collected, when the record was ragged. */
	readonly error?: CSVError
}

/**
 * Represents the result of the record-splitting phase — every
 * {@link RawRecord} the tokenizer produced plus any {@link CSVError}s
 * collected along the way.
 *
 * @example
 * ```ts
 * import type { RecordsResult } from '@orkestrel/csv'
 *
 * const result: RecordsResult = { records: [], errors: [] }
 * ```
 */
export interface RecordsResult {
	/** Holds the raw records, in source order. */
	readonly records: readonly RawRecord[]
	/** Lists the errors collected while splitting (capped at {@link MAX_ERRORS}). */
	readonly errors: readonly CSVError[]
}

/**
 * Represents the result of a full parse — the assembled {@link CSVTable} plus
 * any {@link CSVError}s collected along the way.
 *
 * @example
 * ```ts
 * import type { CSVParseResult } from '@orkestrel/csv'
 *
 * const parsed: CSVParseResult = { table: { columns: ['name'], rows: [] }, errors: [] }
 * ```
 */
export interface CSVParseResult {
	/** Holds the parsed table. */
	readonly table: CSVTable
	/** Lists the errors collected while parsing (capped at {@link MAX_ERRORS}). */
	readonly errors: readonly CSVError[]
}

/**
 * Names how an embedded quote character is escaped inside a quoted field.
 *
 * @example
 * ```ts
 * import type { EscapeStyle } from '@orkestrel/csv'
 *
 * const style: EscapeStyle = 'double'
 * ```
 */
export type EscapeStyle = 'double' | 'backslash'

/**
 * Names the renderer's quoting policy — which fields get wrapped in quotes.
 *
 * @example
 * ```ts
 * import type { QuoteStyle } from '@orkestrel/csv'
 *
 * const style: QuoteStyle = 'minimal'
 * ```
 */
export type QuoteStyle = 'minimal' | 'always' | 'nonnumeric'

/**
 * Names how the parser treats a record whose field count does not match the header.
 *
 * @example
 * ```ts
 * import type { RaggedPolicy } from '@orkestrel/csv'
 *
 * const policy: RaggedPolicy = 'collect'
 * ```
 */
export type RaggedPolicy = 'collect' | 'pad' | 'error'

/**
 * Names a portable storage type for a column — the same literal set
 * `@orkestrel/database` declares as `ColumnStorage` (never imported), so a CSV
 * column map and a database table schema stay drop-in interchangeable.
 *
 * @example
 * ```ts
 * import type { ColumnType } from '@orkestrel/csv'
 *
 * const columnType: ColumnType = 'integer'
 * ```
 */
export type ColumnType = 'text' | 'integer' | 'real' | 'boolean' | 'json' | 'blob'

/**
 * Represents a CSV's declared columns — a map of column name to its value
 * {@link ContractShape}.
 *
 * @remarks
 * Structurally identical to `@orkestrel/database`'s `ColumnMap` (never
 * imported) — the same shape map can describe a CSV's columns and a
 * database table's.
 *
 * @example
 * ```ts
 * import type { Columns } from '@orkestrel/csv'
 * import { stringShape } from '@orkestrel/contract'
 *
 * const columns: Columns = { name: stringShape() }
 * ```
 */
export type Columns = Readonly<Record<string, ContractShape>>

/**
 * Represents the options for parsing CSV text into a {@link CSVTable}.
 *
 * @remarks
 * `delimiter` is the field separator (`,`); `quote` the quote character
 * (`"`); `escape` how an embedded quote is written inside a quoted field —
 * `'double'` doubles it (`""`), `'backslash'` prefixes it (`\"`); `header`
 * whether the first record names the columns (`true`) or is itself data
 * (`false`, columns become `column1..columnN`); `comment` a non-empty leading
 * prefix containing no CR or LF that marks a line as a comment to skip
 * (absent, no line is a comment);
 * `blanks` whether a blank line becomes an empty row (`true`) — a line of only
 * spaces or tabs stays non-blank when `trim` is `false` and becomes blank
 * (omitted when `blanks` is `false`) when `trim` is `true` in both
 * `parseCSV` and `CSVParser`; `trim` whether leading/trailing whitespace is stripped from
 * every unquoted field (`false`); `ragged` how a record whose field count
 * differs from the header is handled — padded/truncated to fit with the
 * error collected (`'collect'`), silently padded/truncated (`'pad'`), or
 * dropped with the error collected (`'error'`); `infer` whether field values
 * are coerced to their inferred type — integer, real, boolean — instead of
 * staying strings (`false`); `limit` a cap on the number of data records
 * parsed, `0` meaning unbounded; `strict` whether a `CSVError` that would
 * otherwise be collected is thrown instead (`false`).
 *
 * @example
 * ```ts
 * import type { ParseOptions } from '@orkestrel/csv'
 *
 * const options: ParseOptions = { delimiter: ';', trim: true, strict: true }
 * ```
 */
export interface ParseOptions {
	readonly delimiter?: string
	readonly quote?: string
	readonly escape?: EscapeStyle
	readonly header?: boolean
	readonly comment?: string
	readonly blanks?: boolean
	readonly trim?: boolean
	readonly ragged?: RaggedPolicy
	readonly infer?: boolean
	readonly limit?: number
	readonly strict?: boolean
}

/**
 * Represents the fully-resolved parse configuration every tokenizer and
 * table-building helper takes — {@link ParseOptions} with every member
 * defaulted except `comment`, which has no default and stays optional.
 *
 * @remarks
 * An absent `comment` is what turns comment handling off, so
 * {@link DEFAULT_PARSE_OPTIONS} declares no `comment` member at all.
 *
 * @example
 * ```ts
 * import type { ResolvedParseOptions } from '@orkestrel/csv'
 * import { DEFAULT_PARSE_OPTIONS } from '@orkestrel/csv'
 *
 * const resolved: ResolvedParseOptions = { ...DEFAULT_PARSE_OPTIONS }
 * ```
 */
export type ResolvedParseOptions = Required<Omit<ParseOptions, 'comment'>> &
	Pick<ParseOptions, 'comment'>

/**
 * Represents the options for rendering a {@link CSVTable} (or row list) back
 * to CSV text.
 *
 * @remarks
 * `delimiter` is the field separator (`,`); `quote` the quote character
 * (`"`); `escape` how an embedded quote is written (`'double'` doubles it,
 * `'backslash'` prefixes it); `newline` the record separator (`\r\n`);
 * `header` whether a header record is emitted (`true`); `columns` the
 * explicit column order to render, defaulting to the first-seen union of
 * keys across all rows; `quotes` the quoting policy — `'minimal'` quotes
 * only fields that need it (containing the delimiter, quote, or a newline),
 * `'always'` quotes every field, `'nonnumeric'` quotes every field whose
 * value is not a plain number; `blank` the text a `null` / `undefined` value
 * serializes to (`''`); `sanitize` whether a field beginning with a
 * formula-injection character (`=`, `+`, `-`, `@`, tab, CR, LF), exempting
 * plain signed numbers such as `-5` and `+5`, is prefixed with a protective
 * `'` per the OWASP CSV-injection guidance (`true`); `bom` whether a UTF-8
 * byte-order-mark is prepended to the output (`false`).
 *
 * @example
 * ```ts
 * import type { RenderOptions } from '@orkestrel/csv'
 *
 * const options: RenderOptions = { newline: '\n', quotes: 'always', bom: true }
 * ```
 */
export interface RenderOptions {
	readonly delimiter?: string
	readonly quote?: string
	readonly escape?: EscapeStyle
	readonly newline?: string
	readonly header?: boolean
	readonly columns?: readonly string[]
	readonly quotes?: QuoteStyle
	readonly blank?: string
	readonly sanitize?: boolean
	readonly bom?: boolean
}

/**
 * Represents the fully-resolved render configuration every quoting and
 * rendering helper takes — {@link RenderOptions} with every member defaulted
 * except `columns`, which has no default and stays optional.
 *
 * @example
 * ```ts
 * import type { ResolvedRenderOptions } from '@orkestrel/csv'
 * import { DEFAULT_RENDER_OPTIONS } from '@orkestrel/csv'
 *
 * const resolved: ResolvedRenderOptions = { ...DEFAULT_RENDER_OPTIONS }
 * ```
 */
export type ResolvedRenderOptions = Required<Omit<RenderOptions, 'columns'>> &
	Pick<RenderOptions, 'columns'>

/**
 * Represents the options for {@link CSVInterface.export}.
 *
 * @remarks
 * `key` names the primary-key column the export is keyed by — one of the
 * table's own columns, defaulting to the first; `columns` overrides the
 * exported column shapes, defaulting to the columns the table was parsed or
 * declared with.
 *
 * @example
 * ```ts
 * import type { ExportOptions } from '@orkestrel/csv'
 *
 * const options: ExportOptions = { key: 'id' }
 * ```
 */
export interface ExportOptions {
	readonly key?: string
	readonly columns?: Columns
}

/**
 * Represents a CSV's portable definition, produced by
 * {@link CSVInterface.export} — the unit of schema exchange across
 * environments.
 *
 * @remarks
 * `@orkestrel/database` declares `TableDefinition { primary, columns,
 * schema }`. This package's {@link Columns} map is structurally identical to
 * that package's `ColumnMap`, and `schema` is the same JSON Schema. This
 * package names the key column `key` where that package names it `primary`.
 * Neither package imports the other.
 *
 * @example
 * ```ts
 * import type { TableExport } from '@orkestrel/csv'
 * import { createCSV } from '@orkestrel/csv'
 *
 * const exported: TableExport = createCSV('id,name\n1,Ada').export()
 * ```
 */
export interface TableExport {
	readonly key: string
	readonly columns: Columns
	readonly schema: JSONSchema
}

/**
 * Names a machine-readable {@link CSVError} code.
 *
 * @example
 * ```ts
 * import type { CSVErrorCode } from '@orkestrel/csv'
 *
 * const code: CSVErrorCode = 'RAGGED_ROW'
 * ```
 */
export type CSVErrorCode =
	| 'UNTERMINATED_QUOTE'
	| 'BAD_QUOTE'
	| 'RAGGED_ROW'
	| 'DUPLICATE_HEADER'
	| 'EMPTY_HEADER'
	| 'LIMIT_EXCEEDED'
	| 'INVALID_OPTION'

/**
 * Represents a parsed, queryable CSV document — the typed {@link CSVTable}
 * plus the query, rewrite, and export operations over it.
 *
 * @example
 * ```ts
 * import type { CSVInterface } from '@orkestrel/csv'
 * import { createCSV } from '@orkestrel/csv'
 *
 * const doc: CSVInterface = createCSV('a,b\n1,2')
 * ```
 */
export interface CSVInterface {
	/** Holds the parsed table (columns + rows). */
	readonly table: CSVTable
	/** Holds the parsed rows, in table order (same as `table.rows`). */
	readonly rows: readonly CSVRow[]
	/** Lists the errors collected while parsing (capped at {@link MAX_ERRORS}). */
	readonly errors: readonly CSVError[]
	/**
	 * Finds the first row matching `predicate`, called with each row and its
	 * index in table order.
	 */
	find(predicate: (row: CSVRow, index: number) => boolean): CSVRow | undefined
	/**
	 * Collects every row matching `predicate`, called with each row and its
	 * index in table order.
	 */
	filter(predicate: (row: CSVRow, index: number) => boolean): readonly CSVRow[]
	/**
	 * Rewrites every row (copy-on-write) and returns a new
	 * {@link CSVInterface}, never mutating this one.
	 */
	map(rewrite: (row: CSVRow, index: number) => CSVRow): CSVInterface
	/** Folds the rows, in table order, into an accumulator through `callback`. */
	reduce<T>(callback: (accumulator: T, row: CSVRow, index: number) => T, initial: T): T
	/**
	 * Returns a web-standard `ReadableStream` over the table's rows (source
	 * order) — a lazy, pull-based, backpressure-respecting source that enqueues
	 * one row per `pull`. A fresh, independently-replayable stream every call;
	 * never mutates the table.
	 */
	stream(): ReadableStream<CSVRow>
	/** Returns the stored {@link CSVTable} — the JSON-serializable projection. */
	toJSON(): CSVTable
	/** Produces a portable {@link TableExport} for moving this CSV's schema elsewhere. */
	export(options?: ExportOptions): TableExport
}

/**
 * Configures a {@link CSVError} instance.
 *
 * @example
 * ```ts
 * import type { CSVErrorOptions } from '@orkestrel/csv'
 *
 * const options: CSVErrorOptions = {
 * 	code: 'UNTERMINATED_QUOTE',
 * 	location: { offset: 12, line: 2, column: 5 },
 * }
 * ```
 */
export interface CSVErrorOptions {
	/** Holds the machine-readable error code. */
	readonly code: CSVErrorCode
	/** Holds optional 1-based line/column and 0-based offset coordinates in the source text. */
	readonly location?: Readonly<Partial<Position>>
	/** Holds structured context identifying the offending field, record, option fault, or limit. */
	readonly context?: Readonly<Record<string, unknown>>
	/** Holds the underlying error that caused this refusal, when present. */
	readonly cause?: unknown
}

/**
 * Names the explicit framing state of a streaming {@link CSVParserInterface}.
 *
 * @example
 * ```ts
 * import type { CSVParserState } from '@orkestrel/csv'
 *
 * const state: CSVParserState = 'idle'
 * ```
 */
export type CSVParserState =
	| 'idle'
	| 'commentHead'
	| 'comment'
	| 'fieldStart'
	| 'unquoted'
	| 'quoted'
	| 'quotedEscape'
	| 'quoteClose'
	| 'discardingCommentHead'
	| 'discardingComment'
	| 'discardingFieldStart'
	| 'discarding'
	| 'discardingQuoted'
	| 'discardingQuotedEscape'
	| 'discardingQuoteClose'
	| 'stopped'

/**
 * Configures a stateful streaming {@link CSVParserInterface}.
 *
 * @remarks
 * Inherits framing, header, comment, blank-line, trimming, ragged-row, data-record `limit`
 * (`0` meaning unbounded), and `strict` policies from {@link ParseOptions} while omitting `infer`.
 * Adds bounded UTF-16 code-unit limits for a single buffered `field` or `record`.
 *
 * @example
 * ```ts
 * import type { CSVParserOptions } from '@orkestrel/csv'
 *
 * const options: CSVParserOptions = {
 * 	header: true,
 * 	field: { limit: 65_536 },
 * 	record: { limit: 1_048_576 },
 * }
 * ```
 */
export interface CSVParserOptions extends Omit<ParseOptions, 'infer'> {
	/** Sets a positive safe-integer UTF-16 code-unit ceiling for any single buffered field on data lines (comment lines skip `field.limit`). */
	readonly field?: { readonly limit?: number }
	/** Sets a positive safe-integer UTF-16 code-unit ceiling for any single buffered record, including comment lines. */
	readonly record?: { readonly limit?: number }
}

/**
 * Decodes chunked CSV text incrementally into {@link CSVRow} records without materializing the full stream.
 *
 * @remarks
 * - **Non-string admission.** `parse` throws `CSVError` with code `'INVALID_OPTION'` for a
 *   non-string chunk without altering buffered fragments or framing state.
 * - **Buffer limits & strict throws.** Exceeding `field.limit` (on data records; comment lines skip
 *   `field.limit`) or `record.limit` (all lines including comment lines) throws `CSVError` with code
 *   `'LIMIT_EXCEEDED'` even when `strict` is `false`. `strict: true` throws on the first token,
 *   header, record-count limit, or ragged-row fault discovered in stream order during `parse` or
 *   `flush`. When `parse` throws, earlier rows decoded in that call are not returned, the remaining
 *   text of that chunk is discarded while tracking data quote/escape/break framing or raw comment
 *   framing across chunks until the next unquoted record break, and later chunks resume cleanly.
 * - **Data-record limit.** Reaching positive `options.limit` stops scanning cleanly in both
 *   `strict: false` and `strict: true` modes so subsequent `parse` and `flush` calls return `[]`
 *   without scanning or recording further errors.
 * - **`header: false` width.** Positional `column1..columnN` are fixed from the first non-omitted
 *   record so rows stream without whole-document buffering.
 *
 * @example
 * ```ts
 * import type { CSVParserInterface, CSVRow } from '@orkestrel/csv'
 *
 * function drain(parser: CSVParserInterface, chunks: readonly string[]): readonly CSVRow[] {
 * 	return [...chunks.flatMap((chunk) => parser.parse(chunk)), ...parser.flush()]
 * }
 * ```
 */
export interface CSVParserInterface {
	/** Exposes the active parser lexical/discard lifecycle state. */
	readonly state: CSVParserState
	/** Holds resolved header columns in source order (empty before the first non-omitted record). */
	readonly columns: readonly string[]
	/** Lists malformed-input errors collected in non-strict mode (capped at {@link MAX_ERRORS}). */
	readonly errors: readonly CSVError[]
	/**
	 * Decodes complete CSV records carried in `chunk` and buffers any incomplete trailing record.
	 *
	 * @throws {CSVError} Thrown when `chunk` is not a string (`'INVALID_OPTION'`), `field.limit` or
	 * `record.limit` overflows (`'LIMIT_EXCEEDED'`), or `strict` is `true` and a parse error occurs.
	 */
	parse(chunk: string): readonly CSVRow[]
	/**
	 * Finalizes any trailing unterminated record at stream end and resets buffer state.
	 *
	 * @throws {CSVError} Thrown when a trailing partial comment prefix replays past `field.limit`
	 * (`'LIMIT_EXCEEDED'`), or when `strict` is `true` and the trailing record has a parse error.
	 */
	flush(): readonly CSVRow[]
	/** Clears buffered fragments, resolved columns, counters, and collected errors for a fresh stream. */
	clear(): void
}

/**
 * Encodes {@link CSVRow} batches incrementally using {@link RenderOptions}.
 *
 * @example
 * ```ts
 * import type { CSVRow, CSVWriterInterface } from '@orkestrel/csv'
 *
 * function emit(writer: CSVWriterInterface, rows: readonly CSVRow[]): string {
 * 	return writer.write(rows)
 * }
 * ```
 */
export interface CSVWriterInterface {
	/** Holds the active output column order, resolved from options or the first non-empty batch. */
	readonly columns: readonly string[]
	/**
	 * Serializes `rows` to CSV text, emitting any configured BOM and header line on the first
	 * non-empty batch, fixing inferred columns on that batch, and ending every record with `newline`.
	 *
	 * @throws {CSVError} Thrown when `rows` is not an array or contains sparse slots, non-record
	 * entries, proxy-trap faults (`length`, `ownKeys`, slot getters), or throwing cell getters,
	 * with code `'INVALID_OPTION'` and without mutating writer state.
	 */
	write(rows: readonly CSVRow[]): string
	/** Resets header/BOM emission state and inferred columns for a fresh output stream. */
	clear(): void
}
