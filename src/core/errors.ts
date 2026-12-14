import type { CSVErrorCode, CSVErrorOptions } from './types.js'
import { holds, INTRINSICS, isFunction, isNumber, isObject } from '@orkestrel/contract'
import { CSV_ERROR_BRAND } from './constants.js'
import { isCSVErrorCode } from './validators.js'

// Invalid operations and programmer errors `throw`, always a `CSVError`
// carrying a machine-readable `code` so a `catch` branches on `error.code`
// instead of parsing the message. A parse-time malformation (an unterminated
// quote, a ragged row) is instead COLLECTED into `CSVParseResult.errors` /
// `CSVInterface.errors` unless `strict` is set, in which case it throws
// immediately.

/**
 * Represents an error surfaced by the CSV layer — either thrown for a
 * programmer error / `strict`-mode parse failure, or collected into a
 * result's `errors` list.
 *
 * @remarks
 * Carries a {@link CSVErrorCode}, an optional `cause` when wrapping an
 * underlying failure, and, for a parse-time malformation, the 1-based
 * `line` / `column` and 0-based `offset` into the source text where it was
 * found, plus an optional `context` bag naming the offending field,
 * record, option fault, or configured limit.
 *
 * @example
 * ```ts
 * import { CSVError } from '@orkestrel/csv'
 *
 * const error = new CSVError('bad quote', {
 * 	code: 'BAD_QUOTE',
 * 	location: { offset: 4, line: 1, column: 5 },
 * })
 * error.code // 'BAD_QUOTE'
 * ```
 */
export class CSVError extends Error {
	readonly code: CSVErrorCode
	declare readonly line?: number
	declare readonly column?: number
	declare readonly offset?: number
	declare readonly context?: Readonly<Record<string, unknown>>

	constructor(message: string, options: CSVErrorOptions) {
		super(message, options.cause !== undefined ? { cause: options.cause } : undefined)
		INTRINSICS.define(this, CSV_ERROR_BRAND, { value: this })
		this.name = 'CSVError'
		this.code = options.code
		if (options.location?.line !== undefined) this.line = options.location.line
		if (options.location?.column !== undefined) this.column = options.location.column
		if (options.location?.offset !== undefined) this.offset = options.location.offset
		if (options.context !== undefined) this.context = options.context
	}
}

/**
 * Narrows an unknown caught value to a {@link CSVError}.
 *
 * @remarks
 * Recognizes branded errors across package copies and subclasses by their code
 * and declared members. Refuses transparent proxies and unbranded look-alikes.
 *
 * @param value - The value to test (typically a `catch` binding)
 * @returns True if `value` is a {@link CSVError}; false otherwise
 *
 * @example
 * ```ts
 * import { isCSVError, parseCSV } from '@orkestrel/csv'
 *
 * try {
 * 	parseCSV('a\n1,2', { strict: true })
 * } catch (error) {
 * 	if (isCSVError(error) && error.code === 'RAGGED_ROW') console.warn(error.line)
 * }
 * ```
 */
export function isCSVError(value: unknown): value is CSVError {
	return holds(() => {
		if (!(value instanceof Error) || INTRINSICS.prototype(value) === Error.prototype) return false
		if (INTRINSICS.describe(value, CSV_ERROR_BRAND)?.value !== value) return false
		if (!isCSVErrorCode(INTRINSICS.reflect.read(value, 'code'))) return false
		const context: unknown = INTRINSICS.reflect.read(value, 'context')
		return (
			(context === undefined || isObject(context) || isFunction(context)) &&
			['line', 'column', 'offset'].every((key) => {
				const member: unknown = INTRINSICS.reflect.read(value, key)
				return member === undefined || isNumber(member)
			})
		)
	})
}
