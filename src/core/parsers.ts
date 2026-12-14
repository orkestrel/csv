import type { CSVParseResult, ParseOptions } from './types.js'
import { isBoolean, isNumber, pickDefined } from '@orkestrel/contract'
import { MAX_ERRORS } from './constants.js'
import { CSVError } from './errors.js'
import { buildRow, deriveHeader, scanRecords, resolveParseOptions } from './helpers.js'
import { coerceInferred, inferRows } from './inferers.js'

// The coercer kind file, whose exported functions all carry the `parse`
// prefix: the table-building spine `parseCSV` and the cell coercers delegating
// to `coerceInferred` in `inferers.ts`.
//
// Dependency direction: strictly acyclic over `helpers.ts` and `inferers.ts`.

/**
 * Parses `input` into a typed {@link CSVParseResult} — header mapping,
 * ragged-row handling, and optional type inference on top of
 * {@link scanRecords}, {@link deriveHeader}, {@link buildRow}, and
 * {@link inferRows}.
 *
 * @remarks
 * Every row is built with a null prototype (see {@link buildRow}), so an
 * untrusted header name (`__proto__`, `constructor`, `prototype`) becomes a
 * plain own property that can never reach `Object.prototype`.
 * `options.limit` caps the number of DATA records — the header record (when
 * `header: true`) is exempt from the cap. `strict: true` throws at the point
 * the FIRST error is discovered — a tokenizer error immediately after
 * {@link scanRecords} returns, a header error immediately after
 * {@link deriveHeader} returns, or a row-building error the instant it is
 * found while iterating the body in record order — instead of scanning to
 * completion and throwing `errors[0]`; the thrown error is identical to the
 * `errors[0]` a non-strict call would collect for the same input. Otherwise
 * `parseCSV` never throws on malformed data, and errors are returned in
 * discovery order — never sorted.
 *
 * @param input - The raw CSV text (BOM optional)
 * @param options - Parse options (see {@link resolveParseOptions})
 * @returns The parsed table plus any errors collected
 * @throws {CSVError} Thrown when parse options fail validation (code
 * `'INVALID_OPTION'`; see {@link resolveParseOptions}), or when `strict` is
 * `true` on the first collected parse error
 *
 * @example
 * ```ts
 * import { parseCSV } from '@orkestrel/csv'
 *
 * parseCSV('a,b\n1,2').table // { columns: ['a', 'b'], rows: [{ a: '1', b: '2' }] }
 * ```
 */
export function parseCSV(input: string, options?: ParseOptions): CSVParseResult {
	const resolved = resolveParseOptions(options)
	// `limit` caps DATA records (see TSDoc), and `scanRecords` caps RAW
	// records header-agnostically - with `header: true` the header would
	// otherwise consume one slot from the cap. Bump the raw limit by one to
	// exempt the header record; `header: false` passes `options` through
	// unchanged when there is no header to exempt.
	const readOptions =
		resolved.header && resolved.limit > 0 ? { ...options, limit: resolved.limit + 1 } : options
	const { records, errors: tokenErrors } = scanRecords(input, readOptions)

	if (resolved.strict) {
		const firstTokenError = tokenErrors[0]
		if (firstTokenError !== undefined) throw firstTokenError
	}

	const header = deriveHeader(records, resolved)
	if (resolved.strict) {
		const firstHeaderError = header.errors[0]
		if (firstHeaderError !== undefined) throw firstHeaderError
	}

	const built = header.body.map((record, index) => {
		const result = buildRow(record, header.columns, resolved)
		if (result.error === undefined) return result
		const error = new CSVError(result.error.message, {
			code: result.error.code,
			location: pickDefined({
				line: result.error.line,
				column: result.error.column,
				offset: result.error.offset,
			}),
			context: { ...result.error.context, index },
		})
		if (resolved.strict) throw error
		return { row: result.row, error }
	})

	const rowErrors = built.flatMap((entry) => (entry.error === undefined ? [] : [entry.error]))
	const rows = built.flatMap((entry) => (entry.row === undefined ? [] : [entry.row]))
	const errors = [...tokenErrors, ...header.errors, ...rowErrors].slice(0, MAX_ERRORS)
	const finalRows = resolved.infer ? inferRows(rows, header.columns) : rows

	return { table: { columns: header.columns, rows: finalRows }, errors }
}

/**
 * Parses a raw cell string into a canonical integer — `undefined` for anything
 * else (leading zeros, decimals, out-of-safe-range magnitude, non-numeric
 * text).
 *
 * @remarks
 * Stricter than `@orkestrel/contract`'s `parseInteger`, which returns `7` for
 * `'007'` and `10000000000000000000` for `'9999999999999999999'`. A CSV cell
 * carrying either is data a spreadsheet wrote verbatim, so this coercer
 * refuses it and the column stays text.
 *
 * @param value - The raw cell text
 * @returns The integer, or `undefined` when `value` is not a canonical
 * integer within `Number.isSafeInteger` range
 *
 * @example
 * ```ts
 * import { parseIntegerCell } from '@orkestrel/csv'
 *
 * parseIntegerCell('42')  // 42
 * parseIntegerCell('007') // undefined
 * ```
 */
export function parseIntegerCell(value: string): number | undefined {
	const parsed = coerceInferred(value, 'integer')
	return isNumber(parsed) ? parsed : undefined
}

/**
 * Parses a raw cell string into a canonical decimal (or integer) — `undefined`
 * for anything else.
 *
 * @remarks
 * `@orkestrel/contract` exports no `parseReal`; its nearest equivalent is
 * `parseNumber`, which returns `7.5` for `'007.5'`. This coercer refuses a
 * leading zero and an unsafe integer part, so a canonical CSV cell is the only
 * text it accepts.
 *
 * @param value - The raw cell text
 * @returns The number, or `undefined` when `value` is not a canonical
 * integer/decimal, or its integer part is out of `Number.isSafeInteger` range
 *
 * @example
 * ```ts
 * import { parseReal } from '@orkestrel/csv'
 *
 * parseReal('3.14') // 3.14
 * parseReal('42')   // 42
 * ```
 */
export function parseReal(value: string): number | undefined {
	const parsed = coerceInferred(value, 'real')
	return isNumber(parsed) ? parsed : undefined
}

/**
 * Parses a raw cell string into a strict boolean — `undefined` for anything
 * other than the exact canonical forms.
 *
 * @remarks
 * Stricter than `@orkestrel/contract`'s `parseBoolean`, which also accepts
 * `'1'` and `'0'`. A CSV column of `1` and `0` is numeric data, so this
 * coercer leaves it to {@link parseIntegerCell}.
 *
 * @param value - The raw cell text
 * @returns The matching boolean for {@link BOOLEAN_TRUE} or
 * {@link BOOLEAN_FALSE}; `undefined` otherwise
 *
 * @example
 * ```ts
 * import { parseBooleanCell } from '@orkestrel/csv'
 *
 * parseBooleanCell('true')  // true
 * parseBooleanCell('True')  // undefined
 * ```
 */
export function parseBooleanCell(value: string): boolean | undefined {
	const parsed = coerceInferred(value, 'boolean')
	return isBoolean(parsed) ? parsed : undefined
}
