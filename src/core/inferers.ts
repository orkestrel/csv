import type { ColumnType, CSVRow } from './types.js'
import { isString } from '@orkestrel/contract'
import {
	BOOLEAN_FALSE,
	BOOLEAN_TRUE,
	CANONICAL_INTEGER_PATTERN,
	REAL_PATTERN,
} from './constants.js'
import { matchesCSVBooleanColumn, matchesCSVNumericColumn } from './helpers.js'

// The value inferers: everything that reads raw cell text and decides what
// type it carries. `inferColumnType` rules one column, `coerceInferred`
// applies canonical integer, decimal, and boolean coercion to one cell, and
// `inferRows` composes both over a built row set.
//
// Dependency direction: depends strictly downward on `types.ts`, `constants.ts`,
// and `helpers.ts` with zero mutual imports back to `parsers.ts`.

/**
 * Infers a whole column's {@link ColumnType} conservatively from its raw
 * string values — never `'json'` or `'blob'` (those require an explicit
 * {@link Columns} declaration). Empty-string cells are ignored entirely (they
 * neither confirm nor demote a type); a column with no non-empty cells is
 * `'text'`.
 *
 * @param values - The column's raw cell values, in row order
 * @returns `'boolean'` when every non-empty cell is exactly `'true'` /
 * `'false'`; `'integer'` when every non-empty cell is a canonical integer
 * within `Number.isSafeInteger` range; `'real'` when every non-empty cell is
 * a canonical integer or decimal (with the same safe-magnitude rule applied
 * to its integer-pattern cells); `'text'` otherwise
 *
 * @example
 * ```ts
 * import { inferColumnType } from '@orkestrel/csv'
 *
 * inferColumnType(['1', '2', '3'])     // 'integer'
 * inferColumnType(['1', '2.5'])        // 'real'
 * inferColumnType(['true', 'false'])   // 'boolean'
 * inferColumnType(['007', '1'])        // 'text'
 * ```
 */
export function inferColumnType(values: readonly string[]): ColumnType {
	const cells = values.filter((value) => value !== '')
	if (cells.length === 0) return 'text'
	if (matchesCSVBooleanColumn(cells)) return 'boolean'
	if (!matchesCSVNumericColumn(cells)) return 'text'
	return cells.some((value) => !CANONICAL_INTEGER_PATTERN.test(value)) ? 'real' : 'integer'
}

/**
 * Coerces one string cell to `type`'s typed representation — the exhaustive
 * per-cell dispatch {@link inferRows} applies after a column's type is known.
 *
 * @param value - The raw cell text
 * @param type - The column's inferred {@link ColumnType} (never `'json'` /
 * `'blob'` — those are never inferred, and pass through unchanged like
 * `'text'`)
 * @returns The canonical integer, real, or boolean for `'integer'`, `'real'`,
 * or `'boolean'` (or `undefined` when `value` fails that type's grammar or
 * safe-integer bounds), or `value` unchanged for `'text'`, `'json'`, or `'blob'`
 *
 * @example
 * ```ts
 * import { coerceInferred } from '@orkestrel/csv'
 *
 * coerceInferred('42', 'integer') // 42
 * coerceInferred('true', 'boolean') // true
 * ```
 */
export function coerceInferred(value: string, type: ColumnType): unknown {
	switch (type) {
		case 'integer': {
			if (!CANONICAL_INTEGER_PATTERN.test(value)) return undefined
			const number = Number(value)
			return Number.isSafeInteger(number) ? number : undefined
		}
		case 'real': {
			if (CANONICAL_INTEGER_PATTERN.test(value)) {
				const number = Number(value)
				return Number.isSafeInteger(number) ? number : undefined
			}
			return REAL_PATTERN.test(value) ? Number(value) : undefined
		}
		case 'boolean':
			if (value === BOOLEAN_TRUE) return true
			if (value === BOOLEAN_FALSE) return false
			return undefined
		case 'text':
		case 'json':
		case 'blob':
			return value
	}
}

/**
 * Applies whole-column type inference to a built row set — per column, infers
 * its {@link ColumnType} from its string cells, then coerces every cell of
 * that type through {@link coerceInferred}.
 *
 * @remarks
 * An empty-string cell becomes `undefined` for any non-`'text'` column
 * (there is nothing to coerce). Copy-on-write — `rows` is never mutated;
 * a fresh row set is returned.
 *
 * @param rows - The built rows (from {@link buildRow})
 * @param columns - The resolved column order
 * @returns A new row set with every column's cells coerced to its inferred type
 *
 * @example
 * ```ts
 * import { inferRows } from '@orkestrel/csv'
 *
 * inferRows([{ a: '1' }, { a: '2' }], ['a']) // [{ a: 1 }, { a: 2 }]
 * ```
 */
export function inferRows(rows: readonly CSVRow[], columns: readonly string[]): readonly CSVRow[] {
	const types = columns.map((column) => {
		const values = rows
			.map((row) => row[column])
			.filter((value): value is string => isString(value))
		return inferColumnType(values)
	})

	return rows.map((row) => {
		const next: CSVRow = Object.create(null)
		for (const key of Object.keys(row)) next[key] = row[key]
		columns.forEach((column, position) => {
			const value = row[column]
			const type = types[position]
			if (!isString(value) || type === undefined) return
			next[column] = value === '' && type !== 'text' ? undefined : coerceInferred(value, type)
		})
		return next
	})
}
