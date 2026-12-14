import type { CSVTable, ExportOptions, CSVRow } from '@src/core'
import { createContract, isRecord, stringShape } from '@orkestrel/contract'
import { captureError, collectStream, requireValue } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { assertAndNarrow } from '../../setup.js'
import { CSV, deriveShapes, isCSVError } from '@src/core'

// The CSV CLASS — the stateful wrapper around a parsed CSVTable, exposing
// query (find/filter/reduce), rewrite (map), streaming, JSON interop, and
// export operations. Parse-behavior corpora live in parsers.test.ts — this
// suite covers only the CLASS's own contract: construction, copy-on-write,
// streaming, and export derivation.

describe('CSV — construction', () => {
	it('parses CSV text into columns and rows', () => {
		const csv = new CSV('a,b\n1,2\n3,4')
		expect(csv.table.columns).toEqual(['a', 'b'])
		expect(csv.rows).toEqual([
			{ a: '1', b: '2' },
			{ a: '3', b: '4' },
		])
	})

	it('surfaces collected parse malformations in errors', () => {
		const csv = new CSV('a,b\n1,2,3')
		expect(csv.errors).toHaveLength(1)
		expect(csv.errors[0]?.code).toBe('RAGGED_ROW')
	})

	it('adopts a CSVTable as-is, with no errors', () => {
		const table: CSVTable = { columns: ['x'], rows: [{ x: 1 }] }
		const csv = new CSV(table)
		expect(csv.table).toBe(table)
		expect(csv.rows).toBe(table.rows)
		expect(csv.errors).toEqual([])
	})

	it('propagates a strict/INVALID_OPTION throw from parseCSV', () => {
		const caught = captureError(() => new CSV('a,b\n1,2', { delimiter: 'xx' }))
		const csvError = assertAndNarrow(isCSVError, caught)
		expect(csvError.code).toBe('INVALID_OPTION')
	})
})

describe('CSV — find / filter / reduce', () => {
	const csv = new CSV('a,b\n1,2\n3,4\n5,6')

	it('`find` returns the first matching row', () => {
		expect(csv.find((row) => row.a === '3')).toEqual({ a: '3', b: '4' })
	})

	it('`find` returns undefined when nothing matches', () => {
		expect(csv.find((row) => row.a === 'nope')).toBeUndefined()
	})

	it('`find` receives the row index', () => {
		expect(csv.find((_row, index) => index === 2)).toEqual({ a: '5', b: '6' })
	})

	it('`filter` collects every matching row, in order', () => {
		expect(csv.filter((row) => Number(row.a) > 1)).toEqual([
			{ a: '3', b: '4' },
			{ a: '5', b: '6' },
		])
	})

	it('`filter` returns an empty array when nothing matches', () => {
		expect(csv.filter(() => false)).toEqual([])
	})

	it('`reduce` folds rows in table order, with the index available', () => {
		const indices = csv.reduce<number[]>((accumulator, _row, index) => {
			accumulator.push(index)
			return accumulator
		}, [])
		expect(indices).toEqual([0, 1, 2])
	})
})

describe('CSV — map (copy-on-write)', () => {
	it('returns a NEW instance with the rewritten rows', () => {
		const csv = new CSV('a,b\n1,2\n3,4')
		const doubled = csv.map((row) => ({ ...row, a: `${Number(row.a) * 2}` }))
		expect(doubled).not.toBe(csv)
		expect(doubled.rows).toEqual([
			{ a: '2', b: '2' },
			{ a: '6', b: '4' },
		])
	})

	it('carries the same columns (reference and content)', () => {
		const csv = new CSV('a,b\n1,2')
		const rewritten = csv.map((row) => row)
		expect(rewritten.table.columns).toBe(csv.table.columns)
		expect(rewritten.table.columns).toEqual(['a', 'b'])
	})

	it('never mutates the original instance', () => {
		const csv = new CSV('a,b\n1,2\n3,4')
		csv.map((row) => ({ ...row, a: 'changed' }))
		expect(csv.rows).toEqual([
			{ a: '1', b: '2' },
			{ a: '3', b: '4' },
		])
	})

	it('carries the source parse errors onto the new instance', () => {
		const csv = new CSV('a,b\n1,2,3')
		const rewritten = csv.map((row) => row)
		expect(rewritten.errors).toEqual(csv.errors)
	})
})

describe('CSV — stream', () => {
	it('returns a web-standard ReadableStream', () => {
		const csv = new CSV('a\n1\n2')
		expect(csv.stream()).toBeInstanceOf(ReadableStream)
	})

	it('yields exactly the rows, in order, using a reader loop', async () => {
		const csv = new CSV('a,b\n1,2\n3,4')
		const reader = csv.stream().getReader()
		const first = await reader.read()
		const second = await reader.read()
		const done = await reader.read()
		expect([first, second, done]).toEqual([
			{ value: { a: '1', b: '2' }, done: false },
			{ value: { a: '3', b: '4' }, done: false },
			{ value: undefined, done: true },
		])
	})

	it('returns a distinct, fully replayable stream on each call', async () => {
		const csv = new CSV('a\n1\n2\n3')
		const first = await collectStream(csv.stream())
		const second = await collectStream(csv.stream())
		expect(first).toEqual(csv.rows)
		expect(second).toEqual(csv.rows)
	})

	it('skips a sparse slot without dropping later rows', async () => {
		const rows: CSVRow[] = []
		rows.length = 3
		rows[1] = { a: '2' }
		rows[2] = { a: '3' }
		const csv = new CSV({ columns: ['a'], rows })

		expect(await collectStream(csv.stream())).toEqual([{ a: '2' }, { a: '3' }])
	})
})

describe('CSV — toJSON', () => {
	it('round-trips through JSON.stringify to a plain { columns, rows } shape', () => {
		const csv = new CSV('a,b\n1,2\n3,4')
		const restored: unknown = JSON.parse(JSON.stringify(csv))
		const record = assertAndNarrow(isRecord, restored)
		expect(record.columns).toEqual(['a', 'b'])
		expect(record.rows).toEqual([
			{ a: '1', b: '2' },
			{ a: '3', b: '4' },
		])
	})
})

describe('CSV — export', () => {
	it('derives one shape per column by default (text / integer / boolean / json)', () => {
		const table: CSVTable = {
			columns: ['name', 'age', 'active', 'meta'],
			rows: [
				{ name: 'a', age: 1, active: true, meta: 'x' },
				{ name: 'b', age: 2, active: false, meta: 1 },
			],
		}
		const csv = new CSV(table)
		const result = csv.export()
		expect(Object.keys(result.columns)).toEqual(['name', 'age', 'active', 'meta'])
		expect(result.columns.name && createContract(result.columns.name).schema.type).toBe('string')
		expect(result.columns.age && createContract(result.columns.age).schema.type).toBe('integer')
		expect(result.columns.active && createContract(result.columns.active).schema.type).toBe(
			'boolean',
		)
		expect(result.columns.meta && createContract(result.columns.meta).schema.type).toBeUndefined()
		const record = assertAndNarrow(isRecord, result.schema)
		const properties = assertAndNarrow(isRecord, record.properties)
		expect(Object.keys(properties)).toEqual(['name', 'age', 'active', 'meta'])
	})

	it('infers an integer shape for whole-number numeric cells', () => {
		const table: CSVTable = { columns: ['n'], rows: [{ n: 1 }, { n: 2 }] }
		const csv = new CSV(table)
		const contract = createContract(
			requireValue(csv.export().columns.n, 'no shape derived for column n'),
		)
		expect(contract.is(3)).toBe(true)
		expect(contract.is(3.5)).toBe(false)
	})

	it('uses columns from options verbatim when given', () => {
		const table: CSVTable = { columns: ['a'], rows: [{ a: '1' }] }
		const csv = new CSV(table)
		const columns: ExportOptions['columns'] = { a: stringShape() }
		const result = csv.export({ columns })
		expect(result.columns).toBe(columns)
	})

	it('defaults key to the first column', () => {
		const csv = new CSV('a,b\n1,2')
		expect(csv.export().key).toBe('a')
	})

	it('honors an explicit valid key', () => {
		const csv = new CSV('a,b\n1,2')
		expect(csv.export({ key: 'b' }).key).toBe('b')
	})

	it('throws INVALID_OPTION for a key not among the table columns', () => {
		const csv = new CSV('a,b\n1,2')
		const caught = captureError(() => csv.export({ key: 'nope' }))
		const csvError = assertAndNarrow(isCSVError, caught)
		expect(csvError.code).toBe('INVALID_OPTION')
	})

	it('throws INVALID_OPTION for an empty table with no columns', () => {
		const csv = new CSV({ columns: [], rows: [] })
		const caught = captureError(() => csv.export())
		const csvError = assertAndNarrow(isCSVError, caught)
		expect(csvError.code).toBe('INVALID_OPTION')
	})

	it('returns a value with key, columns, and JSON Schema properties', () => {
		const csv = new CSV('a,b\n1,2')
		const result = csv.export()
		expect(result.key).toBe('a')
		expect(Object.keys(result.columns)).toEqual(['a', 'b'])
		expect(result.schema.type).toBe('object')
	})

	it('derives the same columns as the standalone deriveShapes helper for a mixed table', () => {
		const table: CSVTable = {
			columns: ['name', 'age', 'active', 'meta'],
			rows: [
				{ name: 'a', age: 1, active: true, meta: 'x' },
				{ name: 'b', age: 2, active: false, meta: 1 },
			],
		}
		const csv = new CSV(table)
		expect(csv.export().columns).toEqual(deriveShapes(table))
	})

	it('preserves a __proto__ column cleanly across export()', () => {
		const csv = new CSV('__proto__,b\n1,2')
		const exported = csv.export()
		expect(exported.key).toBe('__proto__')
		expect(Object.hasOwn(exported.columns, '__proto__')).toBe(true)
		expect(Object.keys(exported.columns)).toEqual(['__proto__', 'b'])
		const schemaRecord = assertAndNarrow(isRecord, exported.schema)
		const properties = assertAndNarrow(isRecord, schemaRecord.properties)
		expect(Object.hasOwn(properties, '__proto__')).toBe(true)
	})
})
