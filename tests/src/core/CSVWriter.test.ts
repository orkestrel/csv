import { BOM } from '@orkestrel/codec'
import { captureError } from '@orkestrel/test'
import { CSVParser, CSVWriter, isCSVError } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	buildLengthProxy,
	buildThrowingCellRow,
	buildThrowingKeysProxyRow,
	buildThrowingLengthProxy,
	buildThrowingRowArray,
} from '../../setup.js'

describe('CSVWriter — options and validation', () => {
	it('throws INVALID_OPTION for unknown keys or invalid dialect options', () => {
		const unknownKey = captureError(() => new CSVWriter(Object.assign({ extra: true })))
		expect(isCSVError(unknownKey) && unknownKey.code).toBe('INVALID_OPTION')

		const badNewline = captureError(() => new CSVWriter(Object.assign({ newline: '\r' })))
		expect(isCSVError(badNewline) && badNewline.code).toBe('INVALID_OPTION')

		const sameChars = captureError(() => new CSVWriter({ delimiter: ';', quote: ';' }))
		expect(isCSVError(sameChars) && sameChars.code).toBe('INVALID_OPTION')
	})

	it('throws INVALID_OPTION when write receives non-array, proxy-length, sparse, or non-record rows without mutating state', () => {
		const writer = new CSVWriter({ bom: true })
		const nonArray = captureError(() => Reflect.apply(writer.write, writer, ['not-an-array']))
		expect(isCSVError(nonArray) && nonArray.code).toBe('INVALID_OPTION')

		const badLength = captureError(() => writer.write(buildThrowingLengthProxy()))
		expect(isCSVError(badLength) && badLength.code).toBe('INVALID_OPTION')
		expect(isCSVError(badLength) ? badLength.cause : undefined).toBeInstanceOf(Error)

		for (const length of [2 ** 32, -1, 1.5]) {
			const invalidLen = captureError(() => writer.write(buildLengthProxy(length)))
			expect(isCSVError(invalidLen) && invalidLen.code).toBe('INVALID_OPTION')
		}

		const revoked = Proxy.revocable([{ a: 1 }], {})
		revoked.revoke()
		const revokedErr = captureError(() => writer.write(revoked.proxy))
		expect(isCSVError(revokedErr) && revokedErr.code).toBe('INVALID_OPTION')

		const inheritedSparse: Array<Record<string, unknown>> = Object.assign([], {
			1: { inherited: 1 },
		})
		const sparseParent: Array<Record<string, unknown>> = []
		Object.setPrototypeOf(sparseParent, inheritedSparse)
		sparseParent[0] = { ok: 1 }
		sparseParent.length = 2
		const sparseErr = captureError(() => writer.write(sparseParent))
		expect(isCSVError(sparseErr) && sparseErr.code).toBe('INVALID_OPTION')
		expect(isCSVError(sparseErr) ? sparseErr.context : undefined).toEqual({ index: 1 })

		const throwingGetterRow = buildThrowingCellRow()
		const getterErr = captureError(() => writer.write([throwingGetterRow]))
		expect(isCSVError(getterErr) && getterErr.code).toBe('INVALID_OPTION')
		expect(isCSVError(getterErr) ? getterErr.context : undefined).toEqual({ index: 0 })
		expect(isCSVError(getterErr) ? getterErr.cause : undefined).toBeInstanceOf(RangeError)

		const nonRecord = captureError(() => Reflect.apply(writer.write, writer, [[{ ok: 1 }, [2]]]))
		expect(isCSVError(nonRecord) && nonRecord.code).toBe('INVALID_OPTION')
		expect(isCSVError(nonRecord) ? nonRecord.context : undefined).toEqual({ index: 1 })

		const slotErr = captureError(() => writer.write(buildThrowingRowArray()))
		expect(isCSVError(slotErr) && slotErr.code).toBe('INVALID_OPTION')
		expect(isCSVError(slotErr) ? slotErr.context : undefined).toEqual({ index: 0 })
		expect(isCSVError(slotErr) ? slotErr.cause : undefined).toBeInstanceOf(Error)

		const keysErr = captureError(() => writer.write([buildThrowingKeysProxyRow()]))
		expect(isCSVError(keysErr) && keysErr.code).toBe('INVALID_OPTION')
		expect(isCSVError(keysErr) ? keysErr.cause : undefined).toBeInstanceOf(RangeError)

		expect(writer.columns).toEqual([])
		expect(writer.write([{ id: 1 }])).toBe(`${BOM}id\r\n1\r\n`)
		expect(writer.columns).toEqual(['id'])
	})
})

describe('CSVWriter — multi-batch emission, BOM, header, sanitization, and clear', () => {
	it('emits BOM and header on the first non-empty batch and clears cleanly', () => {
		const writer = new CSVWriter({ bom: true })
		expect(writer.columns).toEqual([])
		expect(writer.write([])).toBe('')
		expect(writer.columns).toEqual([])

		expect(writer.write([{ id: 1, expr: '=SUM(A1)' }])).toBe(`${BOM}id,expr\r\n1,'=SUM(A1)\r\n`)
		expect(writer.columns).toEqual(['id', 'expr'])
		expect(writer.write([{ id: 2, expr: 'plain' }])).toBe('2,plain\r\n')

		writer.clear()
		expect(writer.columns).toEqual([])
		expect(writer.write([{ name: 'Ada' }])).toBe(`${BOM}name\r\nAda\r\n`)
		expect(writer.columns).toEqual(['name'])
	})

	it('honors configured columns, header: false, quoting styles, and backslash escaping', () => {
		const writer = new CSVWriter({
			columns: ['b', 'a'],
			header: false,
			escape: 'backslash',
			quotes: 'nonnumeric',
			newline: '\n',
			blank: 'NULL',
		})
		expect(writer.columns).toEqual(['b', 'a'])
		expect(
			writer.write([
				{ a: 42, b: 'say "hi"\\x' },
				{ a: null, b: 'ok' },
			]),
		).toBe('"say \\"hi\\"\\\\x",42\n"ok","NULL"\n')
		writer.clear()
		expect(writer.columns).toEqual(['b', 'a'])
	})

	it('round-trips multi-batch CSVWriter output cleanly through CSVParser', () => {
		const writer = new CSVWriter({ bom: true })
		const parser = new CSVParser()
		const batch1 = writer.write([{ id: '1', note: 'alpha,beta' }])
		const batch2 = writer.write([{ id: '2', note: 'line1\nline2' }])
		const rows = [...parser.parse(batch1), ...parser.parse(batch2), ...parser.flush()]
		expect(rows).toEqual([
			{ id: '1', note: 'alpha,beta' },
			{ id: '2', note: 'line1\nline2' },
		])
	})
})
