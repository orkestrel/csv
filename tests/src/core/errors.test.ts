import { CSV_ERROR_CODES, CSVError, isCSVError } from '@src/core'
import { describe, expect, it } from 'vitest'

describe('CSVError', () => {
	it('constructs with CSVErrorOptions including location, context, and cause', () => {
		const cause = new RangeError('root cause')
		const error = new CSVError('quoted field', {
			code: 'BAD_QUOTE',
			location: { line: 2, column: 4, offset: 15 },
			context: { field: 'name' },
			cause,
		})

		expect(error.name).toBe('CSVError')
		expect(error.message).toBe('quoted field')
		expect(error.code).toBe('BAD_QUOTE')
		expect(error.line).toBe(2)
		expect(error.column).toBe(4)
		expect(error.offset).toBe(15)
		expect(error.context).toEqual({ field: 'name' })
		expect(error.cause).toBe(cause)
	})

	it('omits absent optional location, context, and cause properties', () => {
		const error = new CSVError('invalid option', { code: 'INVALID_OPTION' })

		expect(Object.hasOwn(error, 'line')).toBe(false)
		expect(Object.hasOwn(error, 'column')).toBe(false)
		expect(Object.hasOwn(error, 'offset')).toBe(false)
		expect(Object.hasOwn(error, 'context')).toBe(false)
		expect(Object.hasOwn(error, 'cause')).toBe(false)
		expect(error.cause).toBeUndefined()
	})
})

describe('isCSVError', () => {
	it('accepts every declared CSVErrorCode', () => {
		for (const code of CSV_ERROR_CODES) {
			expect(isCSVError(new CSVError(code, { code }))).toBe(true)
		}
	})

	it('accepts a class-instance context', () => {
		class Context {
			readonly [key: string]: unknown
			readonly offset = 8
		}

		const context: Readonly<Record<string, unknown>> = new Context()
		expect(isCSVError(new CSVError('quoted field', { code: 'BAD_QUOTE', context }))).toBe(true)
	})

	it('accepts a callable context', () => {
		const members: Readonly<Record<string, unknown>> = { offset: 8 }
		const context = Object.assign(() => undefined, members)
		expect(isCSVError(new CSVError('quoted field', { code: 'BAD_QUOTE', context }))).toBe(true)
	})

	it('refuses bare branded Error, plain branded objects, unknown codes, invalid members, and proxies', () => {
		const brand = Symbol.for('@orkestrel/csv.CSVError')
		const bare = Object.assign(new Error('bare'), { code: 'BAD_QUOTE' })
		Object.defineProperty(bare, brand, { value: bare })
		const plain: Record<string | symbol, unknown> = { code: 'BAD_QUOTE' }
		Object.defineProperty(plain, brand, { value: plain })
		const real = new CSVError('quoted field', { code: 'BAD_QUOTE' })
		const badCode = new CSVError('bad code', { code: 'BAD_QUOTE' })
		Object.defineProperty(badCode, 'code', { value: 'UNKNOWN' })

		const badLine = new CSVError('bad line', { code: 'BAD_QUOTE' })
		Object.defineProperty(badLine, 'line', { value: '2' })
		const badColumn = new CSVError('bad column', { code: 'BAD_QUOTE' })
		Object.defineProperty(badColumn, 'column', { value: null })
		const badOffset = new CSVError('bad offset', { code: 'BAD_QUOTE' })
		Object.defineProperty(badOffset, 'offset', { value: true })
		const badContext = new CSVError('bad context', { code: 'BAD_QUOTE' })
		Object.defineProperty(badContext, 'context', { value: 'primitive' })

		expect(isCSVError(bare)).toBe(false)
		expect(isCSVError(plain)).toBe(false)
		expect(isCSVError(badCode)).toBe(false)
		expect(isCSVError(badLine)).toBe(false)
		expect(isCSVError(badColumn)).toBe(false)
		expect(isCSVError(badOffset)).toBe(false)
		expect(isCSVError(badContext)).toBe(false)
		expect(isCSVError(new Proxy(real, {}))).toBe(false)
	})
})
