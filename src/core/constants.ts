import type { ParseOptions, RenderOptions } from './types.js'

// Centralized, frozen data the parser / renderer draw their defaults and
// canonical-format patterns from. No behavior lives here.

/**
 * Identifies branded {@link CSVError} instances across copies of this package.
 *
 * @example
 * ```ts
 * import { CSV_ERROR_BRAND, CSVError } from '@orkestrel/csv'
 *
 * Object.hasOwn(new CSVError('bad', { code: 'BAD_QUOTE' }), CSV_ERROR_BRAND) // true
 * ```
 */
export const CSV_ERROR_BRAND: unique symbol = Symbol.for('@orkestrel/csv.CSVError')

/**
 * Lists every machine-readable {@link CSVErrorCode} emitted across this package.
 *
 * @example
 * ```ts
 * import { CSV_ERROR_CODES } from '@orkestrel/csv'
 *
 * CSV_ERROR_CODES.includes('LIMIT_EXCEEDED') // true
 * ```
 */
export const CSV_ERROR_CODES = Object.freeze([
	'UNTERMINATED_QUOTE',
	'BAD_QUOTE',
	'RAGGED_ROW',
	'DUPLICATE_HEADER',
	'EMPTY_HEADER',
	'LIMIT_EXCEEDED',
	'INVALID_OPTION',
] as const)

/**
 * Holds the resolved default {@link ParseOptions} (everything but `comment`,
 * which has no default) — what `parseCSV` uses for any option left
 * unspecified: `{ delimiter: ',', quote: '"', escape: 'double', header: true,
 * blanks: true, trim: false, ragged: 'collect', infer: false, limit: 0,
 * strict: false }`.
 *
 * @remarks
 * An absent `comment` is what leaves comment handling off, so this table
 * declares no `comment` member: see {@link ResolvedParseOptions}.
 *
 * @example
 * ```ts
 * import { DEFAULT_PARSE_OPTIONS } from '@orkestrel/csv'
 *
 * DEFAULT_PARSE_OPTIONS.delimiter // ','
 * ```
 */
export const DEFAULT_PARSE_OPTIONS: Required<Omit<ParseOptions, 'comment'>> = Object.freeze({
	delimiter: ',',
	quote: '"',
	escape: 'double',
	header: true,
	blanks: true,
	trim: false,
	ragged: 'collect',
	infer: false,
	limit: 0,
	strict: false,
})

/**
 * Holds the resolved default {@link RenderOptions} (everything but `columns`,
 * which has no default) — what `renderCSV` uses for any option left
 * unspecified: `{ delimiter: ',', quote: '"', escape: 'double', newline:
 * '\r\n', header: true, quotes: 'minimal', blank: '', sanitize: true, bom:
 * false }`.
 *
 * @example
 * ```ts
 * import { DEFAULT_RENDER_OPTIONS } from '@orkestrel/csv'
 *
 * DEFAULT_RENDER_OPTIONS.newline // '\r\n'
 * ```
 */
export const DEFAULT_RENDER_OPTIONS: Required<Omit<RenderOptions, 'columns'>> = Object.freeze({
	delimiter: ',',
	quote: '"',
	escape: 'double',
	newline: '\r\n',
	header: true,
	quotes: 'minimal',
	blank: '',
	sanitize: true,
	bom: false,
})

/**
 * Lists the leading characters the OWASP CSV-injection guard treats as
 * formula-triggering — a field starting with any of these (exempting plain
 * signed numbers such as `-5` and `+5`) is prefixed with a protective `'`
 * when `RenderOptions.sanitize` is `true`.
 *
 * @example
 * ```ts
 * import { SANITIZE_PREFIXES } from '@orkestrel/csv'
 *
 * SANITIZE_PREFIXES.includes('=') // true
 * ```
 */
export const SANITIZE_PREFIXES: readonly string[] = Object.freeze([
	'=',
	'+',
	'-',
	'@',
	'\t',
	'\r',
	'\n',
])

/**
 * Names the prefix used for positional columns (`column1`, `column2`, …) when
 * `ParseOptions.header` is `false`, or a header field is empty — 1-based,
 * `'column'`.
 *
 * @example
 * ```ts
 * import { POSITIONAL_COLUMN_PREFIX } from '@orkestrel/csv'
 *
 * `${POSITIONAL_COLUMN_PREFIX}1` // 'column1'
 * ```
 */
export const POSITIONAL_COLUMN_PREFIX = 'column'

/**
 * Names the protective prefix {@link sanitizeField} prepends to a field
 * starting with a formula-triggering character (the OWASP CSV-injection
 * guidance), `"'"`.
 *
 * @example
 * ```ts
 * import { SANITIZE_ESCAPE } from '@orkestrel/csv'
 *
 * `${SANITIZE_ESCAPE}=1+1` // "'=1+1"
 * ```
 */
export const SANITIZE_ESCAPE = "'"

/**
 * Names the separator between a disambiguated column name and its collision
 * counter (`name` → `name_2`, `name_3`, …) — see {@link uniqueName}, `'_'`.
 *
 * @example
 * ```ts
 * import { SUFFIX_SEPARATOR } from '@orkestrel/csv'
 *
 * `name${SUFFIX_SEPARATOR}2` // 'name_2'
 * ```
 */
export const SUFFIX_SEPARATOR = '_'

/**
 * Matches a canonical integer only — an optional leading `-`, no leading
 * zeros (except the bare digit `0`), digits only. No `+` sign, no
 * whitespace.
 *
 * @example
 * ```ts
 * import { CANONICAL_INTEGER_PATTERN } from '@orkestrel/csv'
 *
 * CANONICAL_INTEGER_PATTERN.test('-42') // true
 * ```
 */
export const CANONICAL_INTEGER_PATTERN = /^-?(0|[1-9]\d*)$/

/**
 * Matches a canonical decimal only — an optional leading `-`, an integer
 * part with no leading zeros (except the bare digit `0`), an optional `.`
 * followed by at least one digit. No scientific notation, no `NaN` /
 * `Infinity`, no decimal comma, no trailing dot.
 *
 * @example
 * ```ts
 * import { REAL_PATTERN } from '@orkestrel/csv'
 *
 * REAL_PATTERN.test('3.14') // true
 * ```
 */
export const REAL_PATTERN = /^-?(0|[1-9]\d*)(\.\d+)?$/

/**
 * Matches what the renderer treats as a plain number for the `'nonnumeric'`
 * {@link QuoteStyle} and the sanitize `+` / `-` exemption — like
 * {@link REAL_PATTERN} but also allowing a leading `+`.
 *
 * @example
 * ```ts
 * import { NUMERIC_PATTERN } from '@orkestrel/csv'
 *
 * NUMERIC_PATTERN.test('+5') // true
 * ```
 */
export const NUMERIC_PATTERN = /^[+-]?(0|[1-9]\d*)(\.\d+)?$/

/**
 * Names the canonical serialized form of the boolean `true` — the string `'true'`.
 *
 * @example
 * ```ts
 * import { BOOLEAN_TRUE } from '@orkestrel/csv'
 *
 * BOOLEAN_TRUE // 'true'
 * ```
 */
export const BOOLEAN_TRUE = 'true'

/**
 * Names the canonical serialized form of the boolean `false` — the string `'false'`.
 *
 * @example
 * ```ts
 * import { BOOLEAN_FALSE } from '@orkestrel/csv'
 *
 * BOOLEAN_FALSE // 'false'
 * ```
 */
export const BOOLEAN_FALSE = 'false'

/**
 * Sets the maximum number of {@link CSVError}s collected into a parse result,
 * `100` — after the limit is reached, error collection stops (earlier records
 * already parsed are kept, later malformations are silently no longer recorded).
 *
 * @example
 * ```ts
 * import { MAX_ERRORS } from '@orkestrel/csv'
 *
 * MAX_ERRORS // 100
 * ```
 */
export const MAX_ERRORS = 100
