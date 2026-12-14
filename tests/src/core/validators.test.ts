import { isColumnType, isCSVErrorCode, isCSVEscapeStyle, isCSVTable } from '@src/core'
import { describe, expect, it } from 'vitest'

// Every guard here is total: never throws, returns `false` for any
// off-shape input. Row shape checking delegates to `@orkestrel/contract`'s
// `isRecord` (accepting plain object literals and null-prototype objects
// while rejecting null, primitives, arrays, and functions).

describe('isCSVTable', () => {
	it('accepts an empty table and a well-formed table', () => {
		expect(isCSVTable({ columns: [], rows: [] })).toBe(true)
		expect(isCSVTable({ columns: ['a', 'b'], rows: [{ a: 1, b: 'x' }] })).toBe(true)
	})

	it('accepts a table whose rows include a null-prototype row', () => {
		const nullProtoRow = Object.create(null)
		nullProtoRow.a = 1
		expect(isCSVTable({ columns: ['a'], rows: [nullProtoRow] })).toBe(true)
	})

	it('rejects extra top-level keys and a cyclic column list, and accepts a cyclic row, without throwing', () => {
		expect(isCSVTable({ columns: ['a'], rows: [], extra: 1 })).toBe(false)

		const cyclic: Record<string, unknown> = { columns: ['a'] }
		cyclic.rows = [cyclic]
		expect(isCSVTable(cyclic)).toBe(true)

		const cyclicColumns: unknown[] = ['a']
		cyclicColumns.push(cyclicColumns)
		expect(isCSVTable({ columns: cyclicColumns, rows: [] })).toBe(false)
	})

	it('rejects rows containing an array instead of a row record', () => {
		expect(isCSVTable({ columns: ['a'], rows: [[1, 2]] })).toBe(false)
	})

	it('rejects columns containing a number instead of a string', () => {
		expect(isCSVTable({ columns: ['a', 1], rows: [] })).toBe(false)
	})

	it('rejects a value missing required keys', () => {
		expect(isCSVTable({ columns: ['a'] })).toBe(false)
		expect(isCSVTable({ rows: [] })).toBe(false)
		expect(isCSVTable({})).toBe(false)
	})

	it('rejects non-object and null values', () => {
		expect(isCSVTable(null)).toBe(false)
		expect(isCSVTable(undefined)).toBe(false)
		expect(isCSVTable('table')).toBe(false)
	})

	// Leniency lock (residual-risk guard): `isCSVTable` delegates row checks to
	// `isRecord`, so cell values remain unchecked (unlike `csvTableShape`).
	// This case pins the lenient row-cell contract so a future consolidation
	// onto `csvTableShape` cannot happen silently.
	it('accepts a row holding a non-JSON value as a cell (leniency lock)', () => {
		expect(isCSVTable({ columns: ['a'], rows: [{ a: () => {} }] })).toBe(true)
	})
})

describe('isColumnType', () => {
	it('accepts every ColumnType literal', () => {
		expect(isColumnType('text')).toBe(true)
		expect(isColumnType('integer')).toBe(true)
		expect(isColumnType('real')).toBe(true)
		expect(isColumnType('boolean')).toBe(true)
		expect(isColumnType('json')).toBe(true)
		expect(isColumnType('blob')).toBe(true)
	})

	it('rejects an unknown literal, empty string, null, and a number', () => {
		expect(isColumnType('float')).toBe(false)
		expect(isColumnType('')).toBe(false)
		expect(isColumnType(null)).toBe(false)
		expect(isColumnType(7)).toBe(false)
	})
})

describe('isCSVErrorCode', () => {
	it('accepts every declared CSVErrorCode literal and refuses unknown values', () => {
		for (const code of [
			'UNTERMINATED_QUOTE',
			'BAD_QUOTE',
			'RAGGED_ROW',
			'DUPLICATE_HEADER',
			'EMPTY_HEADER',
			'LIMIT_EXCEEDED',
			'INVALID_OPTION',
		]) {
			expect(isCSVErrorCode(code)).toBe(true)
		}
		expect(isCSVErrorCode('UNKNOWN')).toBe(false)
		expect(isCSVErrorCode(null)).toBe(false)
		expect(isCSVErrorCode(1)).toBe(false)
	})
})

describe('isCSVEscapeStyle', () => {
	it('accepts double and backslash and refuses other values', () => {
		expect(isCSVEscapeStyle('double')).toBe(true)
		expect(isCSVEscapeStyle('backslash')).toBe(true)
		expect(isCSVEscapeStyle('single')).toBe(false)
		expect(isCSVEscapeStyle(undefined)).toBe(false)
	})
})
