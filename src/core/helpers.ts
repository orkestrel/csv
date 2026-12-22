import type {
	CSVTable,
	FieldScan,
	HeaderResult,
	ParseOptions,
	Position,
	RawField,
	RawRecord,
	RecordScan,
	RecordsResult,
	RenderOptions,
	ResolvedParseOptions,
	ResolvedRenderOptions,
	CSVRow,
	RowResult,
} from './types.js'
import type { OptionFault } from '@orkestrel/contract'
import {
	CANONICAL_INTEGER_PATTERN,
	DEFAULT_PARSE_OPTIONS,
	DEFAULT_RENDER_OPTIONS,
	BOOLEAN_FALSE,
	BOOLEAN_TRUE,
	MAX_ERRORS,
	NUMERIC_PATTERN,
	POSITIONAL_COLUMN_PREFIX,
	REAL_PATTERN,
	SANITIZE_ESCAPE,
	SANITIZE_PREFIXES,
	SUFFIX_SEPARATOR,
} from './constants.js'
import {
	attempt,
	isArray,
	isBigInt,
	isBoolean,
	isInteger,
	isNumber,
	isString,
	optionFaultToError,
	pickDefined,
} from '@orkestrel/contract'
import { BOM } from '@orkestrel/codec'
import { CSVError } from './errors.js'

// Pure, total helper leaves the parser / renderer compose.
// Aside from option validation leaves (`assertValidSeparators`, `resolveParseOptions`,
// `resolveRenderOptions`), `renderCSV` on invalid options, and `scanRecords` on
// invalid options, functions here are referentially transparent leaves touching no
// external state.
//
// Dependency direction: this file sits at the bottom of the module graph with
// `validators.ts`, `constants.ts`, `errors.ts`, and `types.ts`, and never
// imports `parsers.ts`, `inferers.ts`, or implementation classes.

/**
 * Validates a delimiter / quote pair shared by both {@link resolveParseOptions}
 * and {@link resolveRenderOptions} — each must be exactly one character, they
 * must differ, and neither may be CR, LF, or the BOM character.
 *
 * @param delimiter - The candidate field delimiter
 * @param quote - The candidate quote character
 * @throws {CSVError} Thrown when any delimiter or quote constraint fails, with code `INVALID_OPTION`
 *
 * @example
 * ```ts
 * import { assertValidSeparators } from '@orkestrel/csv'
 *
 * assertValidSeparators(',', '"') // does not throw
 * ```
 */
export function assertValidSeparators(delimiter: string, quote: string): void {
	if (delimiter.length !== 1)
		throw new CSVError('delimiter must be exactly one character', { code: 'INVALID_OPTION' })
	if (quote.length !== 1)
		throw new CSVError('quote must be exactly one character', { code: 'INVALID_OPTION' })
	if (delimiter === quote)
		throw new CSVError('delimiter and quote must not be the same character', {
			code: 'INVALID_OPTION',
		})
	if (matchesBreakChar(delimiter) || delimiter === BOM)
		throw new CSVError('delimiter must not be CR, LF, or a byte-order-mark', {
			code: 'INVALID_OPTION',
		})
	if (matchesBreakChar(quote) || quote === BOM)
		throw new CSVError('quote must not be CR, LF, or a byte-order-mark', {
			code: 'INVALID_OPTION',
		})
}

/**
 * Translates an `@orkestrel/contract` {@link OptionFault} into a coded {@link CSVError}.
 *
 * @param fault - Option validation fault from `resolveOptions`
 * @param door - Identifying constructor or field-group prefix for the message
 * @returns A coded `CSVError` with `INVALID_OPTION`, normalized context, and preserved cause
 *
 * @example
 * ```ts
 * import { defaultOption, isString, resolveOptions } from '@orkestrel/contract'
 * import { refuseCSVOption } from '@orkestrel/csv'
 *
 * const safe = resolveOptions({}, { delimiter: defaultOption(isString, ',') }, {
 * 	door: 'CSVParser',
 * 	refuse: (fault) => refuseCSVOption(fault, 'CSVParser'),
 * })
 * safe.delimiter
 * ```
 */
export function refuseCSVOption(fault: OptionFault, door: string): CSVError {
	return new CSVError(optionFaultToError(fault, door).message, {
		code: 'INVALID_OPTION',
		context: pickDefined({ key: fault.key, reason: fault.reason, known: fault.known }),
		...(fault.cause === undefined ? {} : { cause: fault.cause }),
	})
}

/**
 * Merges `options` over {@link DEFAULT_PARSE_OPTIONS} into a fully-resolved
 * parse configuration.
 *
 * @param options - The caller's partial {@link ParseOptions}
 * @returns The resolved options (`comment` stays optional — it has no default)
 * @throws {CSVError} Thrown when `delimiter` / `quote` fail validation (see
 * {@link assertValidSeparators}), `comment` is an empty string or contains CR or
 * LF, or `limit` is negative or not a finite integer (code `'INVALID_OPTION'`)
 *
 * @example
 * ```ts
 * import { resolveParseOptions } from '@orkestrel/csv'
 *
 * resolveParseOptions({ delimiter: ';' }).delimiter // ';'
 * ```
 */
export function resolveParseOptions(options?: ParseOptions): ResolvedParseOptions {
	const resolved = { ...DEFAULT_PARSE_OPTIONS, ...options }
	assertValidSeparators(resolved.delimiter, resolved.quote)
	if (resolved.comment === '')
		throw new CSVError('comment must not be an empty string', { code: 'INVALID_OPTION' })
	if (
		resolved.comment !== undefined &&
		(resolved.comment.includes('\r') || resolved.comment.includes('\n'))
	)
		throw new CSVError('comment must not contain CR or LF', { code: 'INVALID_OPTION' })
	if (!isInteger(resolved.limit) || resolved.limit < 0)
		throw new CSVError('limit must be a non-negative integer', { code: 'INVALID_OPTION' })
	return resolved
}

/**
 * Merges `options` over {@link DEFAULT_RENDER_OPTIONS} into a fully-resolved
 * render configuration.
 *
 * @param options - The caller's partial {@link RenderOptions}
 * @returns The resolved options (`columns` stays optional — it has no default)
 * @throws {CSVError} Thrown when `delimiter` / `quote` fail validation (see
 * {@link assertValidSeparators}) or `newline` is anything other than `'\n'`
 * or `'\r\n'` (code `'INVALID_OPTION'`)
 *
 * @example
 * ```ts
 * import { resolveRenderOptions } from '@orkestrel/csv'
 *
 * resolveRenderOptions({ newline: '\n' }).newline // '\n'
 * ```
 */
export function resolveRenderOptions(options?: RenderOptions): ResolvedRenderOptions {
	const resolved = { ...DEFAULT_RENDER_OPTIONS, ...options }
	assertValidSeparators(resolved.delimiter, resolved.quote)
	if (resolved.newline !== '\n' && resolved.newline !== '\r\n')
		throw new CSVError("newline must be '\\n' or '\\r\\n'", { code: 'INVALID_OPTION' })
	return resolved
}

/**
 * Disambiguates a single column name against the names already taken — the
 * collision leaf {@link uniqueColumns} composes over an entire header.
 *
 * @param name - The candidate name
 * @param taken - The names already claimed
 * @returns `name` unchanged when not in `taken`; otherwise `name` suffixed
 * `_2`, `_3`, … (see {@link SUFFIX_SEPARATOR}) until a form not in `taken` is found
 *
 * @example
 * ```ts
 * import { uniqueName } from '@orkestrel/csv'
 *
 * uniqueName('a', new Set(['a']))         // 'a_2'
 * uniqueName('a', new Set(['a', 'a_2']))  // 'a_3'
 * ```
 */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
	if (!taken.has(name)) return name
	const suffix = Array.from({ length: taken.size + 1 }, (_, index) => index + 2).find(
		(index) => !taken.has(`${name}${SUFFIX_SEPARATOR}${index}`),
	)
	return `${name}${SUFFIX_SEPARATOR}${suffix}`
}

/**
 * Disambiguates a header's column names deterministically — an empty (or
 * whitespace-only) name becomes positional, and a name that repeats an
 * earlier kept name is suffixed `_2`, `_3`, … until unique.
 *
 * @param names - The raw header names, in column order
 * @returns The disambiguated names, in the same order
 *
 * @example
 * ```ts
 * import { uniqueColumns } from '@orkestrel/csv'
 *
 * uniqueColumns(['a', 'a', ''])  // ['a', 'a_2', 'column3']
 * uniqueColumns(['a', 'a', 'a_2']) // ['a', 'a_2', 'a_2_2']
 * ```
 */
export function uniqueColumns(names: readonly string[]): readonly string[] {
	return Iterator.from(names.entries()).reduce<readonly string[]>((kept, [index, name]) => {
		const base = name.trim() === '' ? `${POSITIONAL_COLUMN_PREFIX}${index + 1}` : name
		return [...kept, uniqueName(base, new Set(kept))]
	}, [])
}

/**
 * Guards a field against CSV/spreadsheet formula injection (the OWASP
 * CSV-injection guidance) — a field starting with a formula-triggering
 * character is prefixed with a protective {@link SANITIZE_ESCAPE}.
 *
 * @param field - The raw field text (already stringified, not yet quoted)
 * @returns `field` prefixed with {@link SANITIZE_ESCAPE} when it starts with
 * `=`, `@`, tab, CR, or LF, or with `+` / `-` UNLESS the whole field is a
 * plain signed number; unchanged otherwise
 *
 * @example
 * ```ts
 * import { sanitizeField } from '@orkestrel/csv'
 *
 * sanitizeField('=SUM(A1)')       // "'=SUM(A1)"
 * sanitizeField('+3.14')          // '+3.14' (a plain number, untouched)
 * sanitizeField('+1 (555) 0123')  // "'+1 (555) 0123"
 * ```
 */
export function sanitizeField(field: string): string {
	const first = field.charAt(0)
	if (first === '' || !SANITIZE_PREFIXES.includes(first)) return field
	if ((first === '+' || first === '-') && NUMERIC_PATTERN.test(field)) return field
	return `${SANITIZE_ESCAPE}${field}`
}

/**
 * Serializes one cell value to its rendered text — the renderer's stringify
 * leaf, applied before sanitize/quote.
 *
 * @param value - The cell value
 * @param blank - The text a `null` / `undefined` value serializes to
 * @returns `blank` for `null` / `undefined`; the string unchanged for a
 * string; `String(value)` for a number/boolean/bigint; `JSON.stringify`'s
 * result for an object/array, degrading to `blank` on a circular value
 *
 * @example
 * ```ts
 * import { serializeCell } from '@orkestrel/csv'
 *
 * serializeCell(null, '')        // ''
 * serializeCell(42, '')          // '42'
 * serializeCell({ a: 1 }, '')    // '{"a":1}'
 * ```
 */
export function serializeCell(value: unknown, blank: string): string {
	if (value === null || value === undefined) return blank
	if (isString(value)) return value
	if (isNumber(value) || isBoolean(value) || isBigInt(value)) return String(value)
	const outcome = attempt(() => JSON.stringify(value))
	return outcome.success && isString(outcome.value) ? outcome.value : blank
}

/**
 * Derives a column order from a plain row list — the first-seen union of
 * every row's keys, in encounter order.
 *
 * @param rows - The rows to scan
 * @returns The union of keys across `rows`, first-seen order
 *
 * @example
 * ```ts
 * import { deriveColumns } from '@orkestrel/csv'
 *
 * deriveColumns([{ a: 1, b: 2 }, { b: 3, c: 4 }]) // ['a', 'b', 'c']
 * ```
 */
export function deriveColumns(rows: readonly CSVRow[]): readonly string[] {
	return [...new Set(rows.flatMap((row) => Object.keys(row)))]
}

/**
 * Builds a null-prototype header {@link CSVRow} mapping every column name to itself.
 *
 * @param columns - Column names in output order
 * @returns A null-prototype row ready for {@link renderRecord}
 *
 * @example
 * ```ts
 * import { buildHeaderCSVRow } from '@orkestrel/csv'
 *
 * buildHeaderCSVRow(['a', 'b']) // { a: 'a', b: 'b' } (null prototype)
 * ```
 */
export function buildHeaderCSVRow(columns: readonly string[]): CSVRow {
	const row: CSVRow = Object.create(null)
	for (const column of columns) row[column] = column
	return row
}

/**
 * Checks `field` against the correctness floor every {@link QuoteStyle}
 * policy respects — a field containing the delimiter, the quote character,
 * CR, or LF must ALWAYS be quoted regardless of policy.
 *
 * @param field - The already-sanitized field text
 * @param options - The resolved render options (see {@link resolveRenderOptions})
 * @returns True if `field` contains the delimiter, quote, CR, or LF; false otherwise
 *
 * @example
 * ```ts
 * import { needsQuote, resolveRenderOptions } from '@orkestrel/csv'
 *
 * needsQuote('a,b', resolveRenderOptions()) // true
 * needsQuote('plain', resolveRenderOptions()) // false
 * ```
 */
export function needsQuote(field: string, options: ResolvedRenderOptions): boolean {
	const delimiterCode = options.delimiter.charCodeAt(0)
	const quoteCode = options.quote.charCodeAt(0)
	for (let index = 0; index < field.length; index += 1) {
		const code = field.charCodeAt(index)
		if (code === quoteCode || matchesCSVFieldEndCode(code, delimiterCode)) return true
	}
	return false
}

/**
 * Wraps `field` in quotes, escaping per `options.escape` — the shared
 * quote-and-escape step every quoting policy applies after deciding `field`
 * needs quoting; it IS the `'always'` {@link QuoteStyle} as well (every field
 * quoted unconditionally).
 *
 * @param field - The field text, already known to need quoting
 * @param options - The resolved render options
 * @returns `field` wrapped in `options.quote`, escaped per `options.escape` —
 * `'double'` doubles every `quote` occurrence; `'backslash'` doubles every
 * literal backslash and prefixes every `quote` with a backslash
 *
 * @example
 * ```ts
 * import { resolveRenderOptions, wrapQuoted } from '@orkestrel/csv'
 *
 * wrapQuoted('a"b', resolveRenderOptions()) // '"a""b"'
 * ```
 */
export function wrapQuoted(field: string, options: ResolvedRenderOptions): string {
	const quote = options.quote
	if (options.escape === 'double') {
		const escaped = field.includes(quote)
			? field.replaceAll(quote, () => `${quote}${quote}`)
			: field
		return `${quote}${escaped}${quote}`
	}
	const withBackslashes = field.includes('\\') ? field.replaceAll('\\', '\\\\') : field
	const escaped = withBackslashes.includes(quote)
		? withBackslashes.replaceAll(quote, () => `\\${quote}`)
		: withBackslashes
	return `${quote}${escaped}${quote}`
}

/**
 * Implements the `'minimal'` {@link QuoteStyle} — quotes a field only when
 * {@link needsQuote} requires it.
 *
 * @param field - The already-sanitized field text
 * @param options - The resolved render options
 * @returns `field`, quoted and escaped when needed; unchanged otherwise
 *
 * @example
 * ```ts
 * import { quoteMinimal, resolveRenderOptions } from '@orkestrel/csv'
 *
 * quoteMinimal('a,b', resolveRenderOptions())  // '"a,b"'
 * quoteMinimal('plain', resolveRenderOptions()) // 'plain'
 * ```
 */
export function quoteMinimal(field: string, options: ResolvedRenderOptions): string {
	return needsQuote(field, options) ? wrapQuoted(field, options) : field
}

/**
 * Implements the `'nonnumeric'` {@link QuoteStyle} — quotes every field whose
 * value is not a plain number (or that {@link needsQuote} requires
 * regardless).
 *
 * @param field - The already-sanitized field text
 * @param options - The resolved render options
 * @returns `field`, quoted and escaped when needed; unchanged otherwise
 *
 * @example
 * ```ts
 * import { quoteNonnumeric, resolveRenderOptions } from '@orkestrel/csv'
 *
 * quoteNonnumeric('42', resolveRenderOptions())   // '42'
 * quoteNonnumeric('text', resolveRenderOptions()) // '"text"'
 * ```
 */
export function quoteNonnumeric(field: string, options: ResolvedRenderOptions): string {
	const shouldQuote = needsQuote(field, options) || !NUMERIC_PATTERN.test(field)
	return shouldQuote ? wrapQuoted(field, options) : field
}

/**
 * Renders one row to one delimited line — serializes every column's cell,
 * optionally sanitizes it, then applies the given quoting policy.
 *
 * @param row - The row to render
 * @param columns - The column order to render, in order
 * @param options - The resolved render options
 * @param quote - The quoting policy function to apply to each field (see
 * {@link quoteMinimal} / {@link wrapQuoted} / {@link quoteNonnumeric})
 * @returns The rendered line, columns joined by `options.delimiter`
 *
 * @example
 * ```ts
 * import { quoteMinimal, renderRecord, resolveRenderOptions } from '@orkestrel/csv'
 *
 * renderRecord({ a: 1, b: 2 }, ['a', 'b'], resolveRenderOptions(), quoteMinimal) // '1,2'
 * ```
 */
export function renderRecord(
	row: CSVRow,
	columns: readonly string[],
	options: ResolvedRenderOptions,
	quote: (field: string, options: ResolvedRenderOptions) => string,
): string {
	return columns
		.map((column) => {
			const serialized = serializeCell(row[column], options.blank)
			const sanitized = options.sanitize ? sanitizeField(serialized) : serialized
			return quote(sanitized, options)
		})
		.join(options.delimiter)
}

/**
 * Selects the quoting-policy function for a resolved `options.quotes`.
 *
 * @param quotes - The resolved {@link QuoteStyle}
 * @returns {@link quoteMinimal}, {@link wrapQuoted} (the `'always'` policy),
 * or {@link quoteNonnumeric}
 *
 * @example
 * ```ts
 * import { quoteStyleToPolicy } from '@orkestrel/csv'
 *
 * quoteStyleToPolicy('always') // wrapQuoted
 * ```
 */
export function quoteStyleToPolicy(
	quotes: ResolvedRenderOptions['quotes'],
): (field: string, options: ResolvedRenderOptions) => string {
	switch (quotes) {
		case 'always':
			return wrapQuoted
		case 'nonnumeric':
			return quoteNonnumeric
		case 'minimal':
			return quoteMinimal
	}
}

/**
 * Renders a {@link CSVTable} (or a plain row list) to CSV text.
 *
 * @remarks
 * Total: a `JSON.stringify` failure (a circular value) degrades to
 * `options.blank` instead of throwing (see {@link serializeCell}). Columns
 * default to `options.columns`, or the source table's own `columns`, or —
 * for a plain row list — {@link deriveColumns}'s first-seen key union. No
 * trailing newline follows the last record.
 *
 * @param input - A {@link CSVTable}, or a plain readonly row list
 * @param options - Render options (see {@link resolveRenderOptions})
 * @returns The rendered CSV text
 * @throws {CSVError} Thrown when render options fail validation, with code `INVALID_OPTION`
 *
 * @example
 * ```ts
 * import { renderCSV } from '@orkestrel/csv'
 *
 * renderCSV({ columns: ['a', 'b'], rows: [{ a: 1, b: 2 }] })
 * // 'a,b\r\n1,2'
 * ```
 */
export function renderCSV(input: CSVTable | readonly CSVRow[], options?: RenderOptions): string {
	const resolved = resolveRenderOptions(options)
	const rows: readonly CSVRow[] = isArray(input) ? input : input.rows
	const columns = resolved.columns ?? (isArray(input) ? deriveColumns(input) : input.columns)
	const quote = quoteStyleToPolicy(resolved.quotes)
	const headerLines = resolved.header
		? [renderRecord(buildHeaderCSVRow(columns), columns, resolved, quote)]
		: []
	const rowLines = rows.map((row) => renderRecord(row, columns, resolved, quote))
	const body = [...headerLines, ...rowLines].join(resolved.newline)
	return resolved.bom ? `${BOM}${body}` : body
}

// ---------------------------------------------------------------------------
// Tokenizer and table-builder leaves.
//
// Each scanner threads a `Position` through the source text; each builder
// turns scanned records into columns and rows. They are pure leaves of the
// parse spine rather than coercers, so they live here rather than in
// `parsers.ts`, whose exported functions all carry the `parse` prefix.
// ---------------------------------------------------------------------------

/**
 * Advances a {@link Position} by `count` NON-line-break characters.
 *
 * @param position - The starting position
 * @param count - The number of code units to advance (default `1`)
 * @returns The advanced position (`line` unchanged, `column`/`offset` shifted by `count`)
 *
 * @example
 * ```ts
 * import { advancePosition } from '@orkestrel/csv'
 *
 * advancePosition({ offset: 0, line: 1, column: 1 }) // { offset: 1, line: 1, column: 2 }
 * ```
 */
export function advancePosition(position: Position, count = 1): Position {
	return { offset: position.offset + count, line: position.line, column: position.column + count }
}

/**
 * Checks whether a UTF-16 code unit represents CR (`13`) or LF (`10`).
 *
 * @param code - UTF-16 code unit from `charCodeAt`
 * @returns True if `code` is CR or LF; false otherwise
 *
 * @example
 * ```ts
 * import { matchesCSVBreakCode } from '@orkestrel/csv'
 *
 * matchesCSVBreakCode(10) // true
 * matchesCSVBreakCode(44) // false
 * ```
 */
export function matchesCSVBreakCode(code: number): boolean {
	return code === 13 || code === 10
}

/**
 * Checks whether a UTF-16 code unit terminates a CSV field (delimiter, CR, or LF).
 *
 * @param code - UTF-16 code unit from `charCodeAt`
 * @param delimiterCode - Expected UTF-16 code unit for the delimiter
 * @returns True if `code` ends the field; false otherwise
 *
 * @example
 * ```ts
 * import { matchesCSVFieldEndCode } from '@orkestrel/csv'
 *
 * matchesCSVFieldEndCode(44, 44) // true
 * matchesCSVFieldEndCode(65, 44) // false
 * ```
 */
export function matchesCSVFieldEndCode(code: number, delimiterCode: number): boolean {
	return code === delimiterCode || matchesCSVBreakCode(code)
}

/**
 * Checks whether `text` holds only ASCII spaces or horizontal tabs over `[start, end)`.
 *
 * @param text - Source string to inspect
 * @param start - Inclusive start offset
 * @param end - Exclusive end offset
 * @returns True if every character in `[start, end)` is space (`0x20`) or tab (`0x09`); false otherwise
 *
 * @example
 * ```ts
 * import { matchesCSVSpaces } from '@orkestrel/csv'
 *
 * matchesCSVSpaces('  \t', 0, 3) // true
 * matchesCSVSpaces(' a ', 0, 3) // false
 * ```
 */
export function matchesCSVSpaces(text: string, start: number, end: number): boolean {
	for (let index = start; index < end; index += 1) {
		const code = text.charCodeAt(index)
		if (code !== 32 && code !== 9) return false
	}
	return true
}

/**
 * Strips leading and trailing ASCII spaces (`0x20`) and tabs (`0x09`) from `value`.
 *
 * @param value - Unquoted CSV field text
 * @returns `value` trimmed of leading and trailing spaces and tabs only
 *
 * @example
 * ```ts
 * import { trimCSVSpaces } from '@orkestrel/csv'
 *
 * trimCSVSpaces(' \tAda\t ') // 'Ada'
 * ```
 */
export function trimCSVSpaces(value: string): string {
	const length = value.length
	for (let start = 0; start < length; start += 1) {
		const startCode = value.charCodeAt(start)
		if (startCode === 32 || startCode === 9) continue
		for (let end = length; end > start; end -= 1) {
			const endCode = value.charCodeAt(end - 1)
			if (endCode === 32 || endCode === 9) continue
			return start === 0 && end === length ? value : value.slice(start, end)
		}
	}
	return ''
}

/**
 * Reports whether a raw field list represents an empty unquoted blank record.
 *
 * @param fields - Raw fields scanned from one record
 * @returns True if the record contains a single unquoted empty field; false otherwise
 *
 * @example
 * ```ts
 * import { matchesBlankCSVRecord } from '@orkestrel/csv'
 *
 * matchesBlankCSVRecord([{ value: '', quoted: false }]) // true
 * matchesBlankCSVRecord([{ value: '', quoted: true }])  // false
 * ```
 */
export function matchesBlankCSVRecord(fields: readonly RawField[]): boolean {
	const first = fields[0]
	return fields.length === 1 && first !== undefined && !first.quoted && first.value === ''
}

/**
 * Checks whether `char` starts a record separator (CR or LF).
 *
 * @param char - A single character
 * @returns True if `char` is `'\r'` or `'\n'`; false otherwise
 *
 * @example
 * ```ts
 * import { matchesBreakChar } from '@orkestrel/csv'
 *
 * matchesBreakChar('\n') // true
 * matchesBreakChar(',')  // false
 * ```
 */
export function matchesBreakChar(char: string): boolean {
	return char === '\r' || char === '\n'
}

/**
 * Consumes exactly one line break (CRLF, bare LF, or bare CR) at `position` —
 * a CRLF pair counts as ONE break.
 *
 * @param source - The source text
 * @param position - The position to test
 * @returns The position immediately after the break (next line, column `1`);
 * `undefined` when `position` is not at a break
 *
 * @example
 * ```ts
 * import { scanBreak } from '@orkestrel/csv'
 *
 * scanBreak('a\r\nb', { offset: 1, line: 1, column: 2 }) // { offset: 3, line: 2, column: 1 }
 * ```
 */
export function scanBreak(source: string, position: Position): Position | undefined {
	const code = source.charCodeAt(position.offset)
	if (code === 13) {
		const width = source.charCodeAt(position.offset + 1) === 10 ? 2 : 1
		return { offset: position.offset + width, line: position.line + 1, column: 1 }
	}
	if (code === 10) return { offset: position.offset + 1, line: position.line + 1, column: 1 }
	return undefined
}

/**
 * Consumes a comment line at `position`, when `options.comment` names one
 * starting there — through the end of that line INCLUDING its break (or
 * end-of-input).
 *
 * @param source - The source text
 * @param position - The position to test
 * @param options - The resolved parse options
 * @returns The position after the whole comment line; `undefined` when
 * `options.comment` is absent or the text at `position` does not start with it
 *
 * @example
 * ```ts
 * import { resolveParseOptions, scanCommentLine } from '@orkestrel/csv'
 *
 * scanCommentLine('#hi\na', { offset: 0, line: 1, column: 1 }, resolveParseOptions({ comment: '#' }))
 * // { offset: 4, line: 2, column: 1 }
 * ```
 */
export function scanCommentLine(
	source: string,
	position: Position,
	options: ResolvedParseOptions,
): Position | undefined {
	if (options.comment === undefined) return undefined
	if (!source.startsWith(options.comment, position.offset)) return undefined
	let breakAt = source.length
	for (
		let index = position.offset;
		index < source.length && breakAt === source.length;
		index += 1
	) {
		const code = source.charCodeAt(index)
		if (matchesCSVBreakCode(code)) breakAt = index
	}
	const cursor = advancePosition(position, breakAt - position.offset)
	return scanBreak(source, cursor) ?? cursor
}

/**
 * Scans one unquoted field starting at `position` — content runs until the
 * delimiter, a line break, or end-of-input.
 *
 * @remarks
 * A quote character appearing mid-field yields a `BAD_QUOTE` error (at that
 * character's position), kept literal in the value. `options.trim` strips
 * leading/trailing spaces and tabs (never full whitespace) from the result.
 *
 * @param source - The source text
 * @param position - The position to start scanning at
 * @param options - The resolved parse options
 * @returns The scanned field, the position immediately after it, and any errors found
 *
 * @example
 * ```ts
 * import { resolveParseOptions, scanUnquoted } from '@orkestrel/csv'
 *
 * scanUnquoted('ab,c', { offset: 0, line: 1, column: 1 }, resolveParseOptions())
 * // { field: { value: 'ab', quoted: false }, next: {...}, errors: [] }
 * ```
 */
export function scanUnquoted(
	source: string,
	position: Position,
	options: ResolvedParseOptions,
): FieldScan {
	const start = position.offset
	const delimiterCode = options.delimiter.charCodeAt(0)
	const quoteCode = options.quote.charCodeAt(0)
	const errors: CSVError[] = []
	let end = start
	let stopped = false
	for (let index = start; index < source.length && !stopped; index += 1) {
		const code = source.charCodeAt(index)
		if (matchesCSVFieldEndCode(code, delimiterCode)) {
			stopped = true
			continue
		}
		if (code === quoteCode) {
			errors.push(
				new CSVError('quote character inside an unquoted field', {
					code: 'BAD_QUOTE',
					location: {
						offset: index,
						line: position.line,
						column: position.column + (index - start),
					},
				}),
			)
		}
		end = index + 1
	}
	const raw = source.slice(start, end)
	const value = options.trim ? trimCSVSpaces(raw) : raw
	const next: Position = {
		offset: end,
		line: position.line,
		column: position.column + (end - start),
	}
	return { field: { value, quoted: false }, next, errors }
}

/**
 * Scans one quoted field starting at `position` — `position` must be AT the
 * opening quote character.
 *
 * @remarks
 * Honors `options.escape`: `'double'` treats a doubled quote (`""`) as one
 * literal quote; `'backslash'` treats a backslash before the quote or another
 * backslash as an escape (a doubled quote is NOT an escape in this mode).
 * End-of-input before the closing quote yields `UNTERMINATED_QUOTE`
 * positioned at the OPENING quote, the field taking everything to
 * end-of-input. Text after the closing quote other than the delimiter, a
 * break, or end-of-input yields `BAD_QUOTE` at the offending character, with
 * the remainder up to the next delimiter/break appended literally.
 *
 * @param source - The source text
 * @param position - The position of the opening quote
 * @param options - The resolved parse options
 * @returns The scanned field, the position immediately after it, and any errors found
 *
 * @example
 * ```ts
 * import { resolveParseOptions, scanQuoted } from '@orkestrel/csv'
 *
 * scanQuoted('"ab"', { offset: 0, line: 1, column: 1 }, resolveParseOptions())
 * // { field: { value: 'ab', quoted: true }, next: {...}, errors: [] }
 * ```
 */
export function scanQuoted(
	source: string,
	position: Position,
	options: ResolvedParseOptions,
): FieldScan {
	const open = position
	const start = open.offset + 1
	const length = source.length
	const quoteCode = options.quote.charCodeAt(0)
	const backslashEscape = options.escape === 'backslash'
	const parts: string[] = []
	let segmentStart = start
	let skipUntil = start
	let line = open.line
	let lineStart = open.offset - (open.column - 1)
	let closedAt = -1
	for (let index = start; index < length && closedAt < 0; index += 1) {
		if (index < skipUntil) continue
		const code = source.charCodeAt(index)
		if (backslashEscape && code === 92) {
			if (index + 1 < length) {
				const nextCode = source.charCodeAt(index + 1)
				if (nextCode === quoteCode || nextCode === 92) {
					if (index > segmentStart) parts.push(source.slice(segmentStart, index))
					segmentStart = index + 1
					skipUntil = index + 2
				}
			}
			continue
		}
		if (code === quoteCode) {
			if (!backslashEscape && index + 1 < length && source.charCodeAt(index + 1) === quoteCode) {
				if (index > segmentStart) parts.push(source.slice(segmentStart, index))
				segmentStart = index + 1
				skipUntil = index + 2
				continue
			}
			closedAt = index
			continue
		}
		if (code === 13) {
			line += 1
			const step = index + 1 < length && source.charCodeAt(index + 1) === 10 ? 2 : 1
			lineStart = index + step
			skipUntil = lineStart
			continue
		}
		if (code === 10) {
			line += 1
			lineStart = index + 1
		}
	}
	if (closedAt < 0) {
		const tail = source.slice(segmentStart)
		const value = parts.length === 0 ? tail : `${parts.join('')}${tail}`
		return {
			field: { value, quoted: true },
			next: { offset: length, line, column: length - lineStart + 1 },
			errors: [
				new CSVError('quoted field never closed', { code: 'UNTERMINATED_QUOTE', location: open }),
			],
		}
	}
	const lastSegment = source.slice(segmentStart, closedAt)
	const value = parts.length === 0 ? lastSegment : `${parts.join('')}${lastSegment}`
	const afterCloseOffset = closedAt + 1
	const next: Position = {
		offset: afterCloseOffset,
		line,
		column: afterCloseOffset - lineStart + 1,
	}
	if (afterCloseOffset >= length) return { field: { value, quoted: true }, next, errors: [] }
	const afterCode = source.charCodeAt(afterCloseOffset)
	if (matchesCSVFieldEndCode(afterCode, options.delimiter.charCodeAt(0))) {
		return { field: { value, quoted: true }, next, errors: [] }
	}
	const error = new CSVError('unexpected character after a closing quote', {
		code: 'BAD_QUOTE',
		location: next,
	})
	const delimiterCode = options.delimiter.charCodeAt(0)
	let tailEnd = afterCloseOffset
	let tailStopped = false
	for (let index = afterCloseOffset; index < length && !tailStopped; index += 1) {
		const code = source.charCodeAt(index)
		if (matchesCSVFieldEndCode(code, delimiterCode)) {
			tailStopped = true
		} else {
			tailEnd = index + 1
		}
	}
	return {
		field: { value: `${value}${source.slice(afterCloseOffset, tailEnd)}`, quoted: true },
		next: { offset: tailEnd, line, column: tailEnd - lineStart + 1 },
		errors: [error],
	}
}

/**
 * Scans one field at `position` — dispatches to {@link scanQuoted} when the
 * character there is `options.quote`, else {@link scanUnquoted}.
 *
 * @param source - The source text
 * @param position - The position to start scanning at
 * @param options - The resolved parse options
 * @returns The scanned field, the position immediately after it, and any errors found
 *
 * @example
 * ```ts
 * import { resolveParseOptions, scanField } from '@orkestrel/csv'
 *
 * scanField('"a",b', { offset: 0, line: 1, column: 1 }, resolveParseOptions()).field
 * // { value: 'a', quoted: true }
 * ```
 */
export function scanField(
	source: string,
	position: Position,
	options: ResolvedParseOptions,
): FieldScan {
	return source.charAt(position.offset) === options.quote
		? scanQuoted(source, position, options)
		: scanUnquoted(source, position, options)
}

/**
 * Scans one full record at `position` — fields separated by
 * `options.delimiter`, ending at a break (consumed through {@link scanBreak}) or
 * end-of-input.
 *
 * @param source - The source text
 * @param position - The position the record starts at
 * @param options - The resolved parse options
 * @returns The scanned record (`record.start` is `position`), the position
 * immediately after it, and any errors found across its fields
 *
 * @example
 * ```ts
 * import { resolveParseOptions, scanRecord } from '@orkestrel/csv'
 *
 * scanRecord('a,b\nc', { offset: 0, line: 1, column: 1 }, resolveParseOptions()).record.fields
 * // [{ value: 'a', quoted: false }, { value: 'b', quoted: false }]
 * ```
 */
export function scanRecord(
	source: string,
	position: Position,
	options: ResolvedParseOptions,
): RecordScan {
	if (position.offset >= source.length) {
		const scan = scanField(source, position, options)
		return {
			record: { fields: [scan.field], start: position },
			next: scan.next,
			errors: scan.errors,
		}
	}
	const delimiterCode = options.delimiter.charCodeAt(0)
	const scans: FieldScan[] = []
	for (
		let scan: FieldScan | undefined = scanField(source, position, options);
		scan !== undefined;
		scan =
			scan.next.offset < source.length && source.charCodeAt(scan.next.offset) === delimiterCode
				? scanField(source, advancePosition(scan.next), options)
				: undefined
	) {
		scans.push(scan)
	}
	const lastNext = scans.reduce<Position | undefined>((_, scan) => scan.next, undefined) ?? position
	const nextPosition =
		lastNext.offset >= source.length ? lastNext : (scanBreak(source, lastNext) ?? lastNext)
	return {
		record: { fields: scans.map((scan) => scan.field), start: position },
		next: nextPosition,
		errors: scans.flatMap((scan) => scan.errors),
	}
}

/**
 * Splits `input` into raw, un-mapped {@link RawRecord}s — the tokenizer phase
 * beneath {@link parseCSV}.
 *
 * @remarks
 * A single leading UTF-8 byte-order-mark is stripped before scanning; every
 * reported {@link Position} is relative to the text AFTER that removal. A
 * record separator at end-of-input does not produce a trailing empty
 * record, so a trailing-newline input and a no-trailing-newline input yield
 * identical records. After {@link MAX_ERRORS} errors have been collected,
 * further malformations are silently no longer recorded — each leaf still
 * CONSTRUCTS its `CSVError` (the cap bounds the collected list, not leaf
 * allocation).
 *
 * @param input - The raw CSV text (BOM optional)
 * @param options - Parse options (see {@link resolveParseOptions}); `header`,
 * `ragged`, `infer`, and `strict` are ignored here — they apply only in
 * {@link parseCSV}
 * @returns The raw records plus any errors collected while splitting
 * @throws {CSVError} Thrown when parse options fail validation, with code `INVALID_OPTION`
 *
 * @example
 * ```ts
 * import { scanRecords } from '@orkestrel/csv'
 *
 * scanRecords('a,b\n1,2').records[0].fields // [{value:'a',quoted:false},{value:'b',quoted:false}]
 * ```
 */
export function scanRecords(input: string, options?: ParseOptions): RecordsResult {
	const resolved = resolveParseOptions(options)
	const text = input.startsWith(BOM) ? input.slice(BOM.length) : input
	const commentFirstCode =
		resolved.comment !== undefined && resolved.comment.length > 0
			? resolved.comment.charCodeAt(0)
			: -1
	const records: RawRecord[] = []
	const errors: CSVError[] = []
	let position: Position = { offset: 0, line: 1, column: 1 }
	let stopped = false
	for (let index = 0; index < text.length && !stopped; index += 1) {
		if (index < position.offset) continue
		const recordStart = position
		const afterComment =
			commentFirstCode >= 0 && text.charCodeAt(index) === commentFirstCode
				? scanCommentLine(text, position, resolved)
				: undefined
		if (afterComment !== undefined) {
			position = afterComment
			continue
		}
		const scan = scanRecord(text, position, resolved)
		for (const error of scan.errors) {
			if (errors.length < MAX_ERRORS) errors.push(error)
		}
		const omitted = matchesBlankCSVRecord(scan.record.fields) && !resolved.blanks
		if (!omitted && resolved.limit > 0 && records.length >= resolved.limit) {
			if (errors.length < MAX_ERRORS)
				errors.push(
					new CSVError('record limit exceeded', { code: 'LIMIT_EXCEEDED', location: recordStart }),
				)
			stopped = true
			continue
		}
		if (!omitted) records.push(scan.record)
		position = scan.next
	}
	return { records, errors }
}

/**
 * Resolves a table's header from its raw records — disambiguates the first
 * record's names when `options.header` is `true`, or generates positional
 * names sized to the widest record otherwise.
 *
 * @remarks
 * `header: true` disambiguates through {@link uniqueColumns}, collecting
 * `EMPTY_HEADER` for a blank raw name and `DUPLICATE_HEADER` for a repeat of
 * an earlier raw name, both positioned at the header record's
 * {@link Position}. `header: false` generates positional names sized to the
 * widest record, and every record is body.
 *
 * @param records - The raw records (from {@link scanRecords})
 * @param options - The resolved parse options
 * @returns The resolved columns, the body records (header excluded), and any
 * header errors
 *
 * @example
 * ```ts
 * import { deriveHeader, resolveParseOptions, scanRecords } from '@orkestrel/csv'
 *
 * deriveHeader(scanRecords('a,a\n1,2').records, resolveParseOptions())
 * // { columns: ['a', 'a_2'], body: [...], errors: [...] }
 * ```
 */
export function deriveHeader(
	records: readonly RawRecord[],
	options: ResolvedParseOptions,
): HeaderResult {
	if (!options.header) {
		const width = records.reduce((max, record) => Math.max(max, record.fields.length), 0)
		const columns = Array.from(
			{ length: width },
			(_, index) => `${POSITIONAL_COLUMN_PREFIX}${index + 1}`,
		)
		return { columns, body: records, errors: [] }
	}

	const first = records[0]
	if (first === undefined) return { columns: [], body: [], errors: [] }

	const rawNames = first.fields.map((field) => field.value)
	const columns = uniqueColumns(rawNames)
	const errors = rawNames.flatMap((name, index) => {
		if (name.trim() === '') {
			return [
				new CSVError('header name is empty', {
					code: 'EMPTY_HEADER',
					location: first.start,
					context: { index },
				}),
			]
		}
		if (rawNames.indexOf(name) < index) {
			return [
				new CSVError('header name repeats an earlier one', {
					code: 'DUPLICATE_HEADER',
					location: first.start,
					context: { name, index },
				}),
			]
		}
		return []
	})

	return { columns, body: records.slice(1), errors }
}

/**
 * Builds one {@link RawRecord} into one null-prototype {@link CSVRow}, padding
 * or truncating to `columns.length` per `options.ragged`.
 *
 * @remarks
 * `'pad'` pads/truncates silently (no error). `'collect'` pads/truncates AND
 * collects a `RAGGED_ROW` error (with `dropped` values in its context for an
 * over-wide record), positioned at `record.start`. `'error'` omits the row
 * entirely (only the error is returned).
 *
 * @param record - The raw record to build
 * @param columns - The resolved column order
 * @param options - The resolved parse options
 * @returns The built row, and the ragged-row error when one occurs
 *
 * @example
 * ```ts
 * import { buildRow, resolveParseOptions, scanRecords } from '@orkestrel/csv'
 *
 * buildRow(scanRecords('1,2').records[0], ['a', 'b', 'c'], resolveParseOptions())
 * // { row: { a: '1', b: '2', c: undefined }, error: CSVError('RAGGED_ROW', ...) }
 * ```
 */
export function buildRow(
	record: RawRecord,
	columns: readonly string[],
	options: ResolvedParseOptions,
): RowResult {
	const width = columns.length
	const fields = record.fields
	const actual = fields.length
	const row: CSVRow = Object.create(null)
	for (let position = 0; position < width; position += 1) {
		const columnName = columns[position]
		if (columnName === undefined) continue
		const field = fields[position]
		row[columnName] = field === undefined ? undefined : field.value
	}

	if (actual === width) return { row }

	if (actual < width) {
		if (options.ragged === 'pad') return { row }
		const error = new CSVError('record has fewer fields than columns', {
			code: 'RAGGED_ROW',
			location: record.start,
			context: { expected: width, actual },
		})
		return options.ragged === 'error' ? { error } : { row, error }
	}

	if (options.ragged === 'pad') return { row }
	const dropped = fields.slice(width).map((field) => field.value)
	const error = new CSVError('record has more fields than columns', {
		code: 'RAGGED_ROW',
		location: record.start,
		context: { expected: width, actual, dropped },
	})
	return options.ragged === 'error' ? { error } : { row, error }
}

/**
 * Checks whether every non-empty string cell holds canonical `'true'` or `'false'`.
 *
 * @param cells - Non-empty raw cell strings
 * @returns True if `cells` is non-empty and all values equal `'true'` or `'false'`; false otherwise
 *
 * @example
 * ```ts
 * import { matchesCSVBooleanColumn } from '@orkestrel/csv'
 *
 * matchesCSVBooleanColumn(['true', 'false']) // true
 * matchesCSVBooleanColumn(['true', '1'])     // false
 * ```
 */
export function matchesCSVBooleanColumn(cells: readonly string[]): boolean {
	return (
		cells.length > 0 && cells.every((value) => value === BOOLEAN_TRUE || value === BOOLEAN_FALSE)
	)
}

/**
 * Checks whether every non-empty string cell holds a canonical safe integer or real decimal.
 *
 * @param cells - Non-empty raw cell strings
 * @returns True if `cells` is non-empty and all values match canonical integer or decimal rules; false otherwise
 *
 * @example
 * ```ts
 * import { matchesCSVNumericColumn } from '@orkestrel/csv'
 *
 * matchesCSVNumericColumn(['1', '2.5']) // true
 * matchesCSVNumericColumn(['007', '1']) // false
 * ```
 */
export function matchesCSVNumericColumn(cells: readonly string[]): boolean {
	return (
		cells.length > 0 &&
		cells.every((value) =>
			CANONICAL_INTEGER_PATTERN.test(value)
				? Number.isSafeInteger(Number(value))
				: REAL_PATTERN.test(value),
		)
	)
}

/**
 * Checks whether `text` looks like a valid, headered CSV document rather than
 * prose, JSON, HTML, Markdown, or malformed delimited text.
 *
 * @param text - The candidate text to inspect
 * @returns True if `text` parses cleanly with a valid header, at least two
 * columns, at least two data rows, uniform column counts, and (for two-column
 * inputs) at least one non-`'text'` inferred column; false otherwise
 *
 * @example
 * ```ts
 * import { matchesCSV } from '@orkestrel/csv'
 *
 * matchesCSV('id,name\n1,Ada\n2,Grace') // true
 * matchesCSV('Alice said, hello.\nBob replied, bye.') // false
 * ```
 */
export function matchesCSV(text: string): boolean {
	if (!isString(text)) return false
	const source = text.startsWith(BOM) ? text.slice(BOM.length) : text
	const trimmed = source.trim()
	if (trimmed === '') return false
	const leadingNonCSV = new Set(['{', '[', '<', '#', '|'])
	if (leadingNonCSV.has(trimmed.charAt(0))) return false

	const resolved = resolveParseOptions({
		header: true,
		ragged: 'error',
		infer: false,
		strict: false,
	})
	const scanned = scanRecords(text, resolved)
	if (scanned.errors.length > 0) return false
	const header = deriveHeader(scanned.records, resolved)
	if (header.errors.length > 0) return false
	const columns = header.columns
	if (columns.length < 2 || header.body.length < 2) return false
	if (new Set(columns).size !== columns.length) return false

	const headerPattern = /^[\p{L}_][\p{L}\p{N} _/-]{0,63}$/u
	for (const column of columns) {
		if (column === '' || column !== column.trim() || column.length > 64) return false
		if (leadingNonCSV.has(column.charAt(0)) || column.startsWith(' ')) return false
		if (/[.?!]$/u.test(column)) return false
		if (column.split(/\s+/u).length > 4) return false
		if (!headerPattern.test(column)) return false
	}

	const built = header.body.map((record) => buildRow(record, columns, resolved))
	if (built.some((result) => result.error !== undefined || result.row === undefined)) return false
	const rows = built.flatMap((result) => (result.row === undefined ? [] : [result.row]))
	if (rows.length < 2) return false
	if (rows.some((row) => columns.some((column) => row[column] === undefined))) return false

	if (columns.length >= 3) return true

	return columns.some((column) => {
		const cells = rows
			.map((row) => row[column])
			.filter((value): value is string => isString(value) && value !== '')
		return matchesCSVBooleanColumn(cells) || matchesCSVNumericColumn(cells)
	})
}
