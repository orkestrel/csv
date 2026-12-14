import type { Guard } from '@orkestrel/contract'
import type { ColumnType, CSVErrorCode, CSVTable, EscapeStyle } from './types.js'
import { arrayOf, isRecord, isString, literalOf, recordOf } from '@orkestrel/contract'
import { CSV_ERROR_CODES } from './constants.js'

// Guards here are total - never throw, return `false` for any off-shape
// input. `isCSVTable` validates arbitrary `unknown` input (a deserialized
// table, a value crossing a process boundary) against the CSVTable structure
// (types.ts), delegating its row check to `@orkestrel/contract`'s `isRecord`
// directly; `isColumnType`, `isCSVErrorCode`, and `isCSVEscapeStyle` narrow
// exported literals.

/**
 * Determines whether an arbitrary value is a valid {@link CSVTable} — an
 * array of column names plus an array of {@link CSVRow}s with no extra
 * top-level keys.
 *
 * @remarks
 * Total: never throws, even on cyclic or pathologically deep input — every
 * combinator involved (`recordOf`, `arrayOf`) is throw-contained per the
 * `@orkestrel/contract` guard contract. `recordOf` rejects any own
 * enumerable top-level key other than `'columns'` and `'rows'`. Each row is
 * validated through `@orkestrel/contract`'s `isRecord`, which accepts BOTH
 * an object literal and a null-prototype object (`Object.create(null)`) —
 * the shape the CSV parser deliberately produces for parsed rows — while
 * rejecting arrays, functions, and non-object values.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed {@link CSVTable}; false otherwise
 *
 * @example
 * ```ts
 * import { isCSVTable } from '@orkestrel/csv'
 *
 * isCSVTable({ columns: ['a'], rows: [{ a: 1 }] }) // true
 * isCSVTable({ columns: 'a', rows: [] })            // false
 * ```
 */
export const isCSVTable: Guard<CSVTable> = recordOf({
	columns: arrayOf(isString),
	rows: arrayOf(isRecord),
})

/**
 * Determines whether a value is a valid {@link ColumnType} literal.
 *
 * @param value - The value to test
 * @returns True if `value` is a {@link ColumnType} literal; false otherwise
 *
 * @example
 * ```ts
 * import { isColumnType } from '@orkestrel/csv'
 *
 * isColumnType('integer') // true
 * isColumnType('float')   // false
 * ```
 */
export const isColumnType: Guard<ColumnType> = literalOf(
	'text',
	'integer',
	'real',
	'boolean',
	'json',
	'blob',
)

/**
 * Determines whether a value is a valid {@link CSVErrorCode} literal.
 *
 * @param value - The value to test
 * @returns True if `value` is a {@link CSVErrorCode}; false otherwise
 *
 * @example
 * ```ts
 * import { isCSVErrorCode } from '@orkestrel/csv'
 *
 * isCSVErrorCode('RAGGED_ROW') // true
 * isCSVErrorCode('UNKNOWN')    // false
 * ```
 */
export const isCSVErrorCode: Guard<CSVErrorCode> = literalOf(...CSV_ERROR_CODES)

/**
 * Determines whether a value is a valid {@link EscapeStyle} literal.
 *
 * @param value - The value to test
 * @returns True if `value` is `'double'` or `'backslash'`; false otherwise
 *
 * @example
 * ```ts
 * import { isCSVEscapeStyle } from '@orkestrel/csv'
 *
 * isCSVEscapeStyle('double')    // true
 * isCSVEscapeStyle('backslash') // true
 * ```
 */
export const isCSVEscapeStyle: Guard<EscapeStyle> = literalOf('double', 'backslash')
