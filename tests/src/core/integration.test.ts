import { BOM } from '@orkestrel/codec'
import { captureError } from '@orkestrel/test'
import {
	CSV,
	CSVParser,
	CSVWriter,
	createCSV,
	createCSVParser,
	createCSVWriter,
	createTableContract,
	isCSVError,
	matchesCSV,
	parseCSV,
	renderCSV,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { sliceSeededText } from '../../setup.js'

describe('core integration', () => {
	it('round-trips multi-batch streaming parsing, writing, CSV querying, and contract validation', () => {
		const raw = `${BOM}# header note\r\nid,name,score\r\n# inline note\r\n1,"Ada, L.",42\r\n2,"Grace ""G""\r\nHopper",85\r\n`
		const parser = createCSVParser({ comment: '#', strict: false })
		const streamedRows = [
			...sliceSeededText(raw, 19).flatMap((chunk) => parser.parse(chunk)),
			...parser.flush(),
		]
		expect(parser.state).toBe('idle')
		expect(parser.columns).toEqual(['id', 'name', 'score'])
		expect(parser.errors).toEqual([])

		const writer = createCSVWriter({ bom: true, quotes: 'nonnumeric' })
		const emitted = `${writer.write(streamedRows.slice(0, 1))}${writer.write(streamedRows.slice(1))}`
		expect(matchesCSV(emitted)).toBe(true)

		const reconstructed = createCSV(emitted, { infer: true })
		const csv = new CSV(parseCSV(emitted, { infer: true }).table)
		expect(reconstructed.rows).toEqual(csv.rows)
		expect(reconstructed.rows).toEqual([
			{ id: 1, name: 'Ada, L.', score: 42 },
			{ id: 2, name: 'Grace "G"\r\nHopper', score: 85 },
		])

		const contract = createTableContract(reconstructed.export().columns)
		for (const row of csv.rows) {
			expect(contract.is(row)).toBe(true)
		}

		const rewritten = reconstructed.map((row) => ({ ...row, score: Number(row.score) + 1 }))
		expect(renderCSV(rewritten.table, { newline: '\n' })).toBe(
			'id,name,score\n1,"Ada, L.",43\n2,"Grace ""G""\r\nHopper",86',
		)
	})

	it('recovers from limit and strict throws cleanly across subsequent streaming batches', () => {
		const parser = new CSVParser({ comment: '#', field: { limit: 6 }, strict: false })
		expect(parser.parse('a,b\n')).toEqual([])
		const firstFault = captureError(() =>
			parser.parse('#comment_line_longer_than_field_limit\n1,"x'),
		)
		expect(firstFault).toBeUndefined()
		expect(parser.parse('y"\n')).toEqual([{ a: '1', b: 'xy' }])

		const overflow = captureError(() => parser.parse('1,abcdefg\nignored'))
		expect(isCSVError(overflow) && overflow.code).toBe('LIMIT_EXCEEDED')
		expect(parser.parse('\n2,ok\n')).toEqual([{ a: '2', b: 'ok' }])

		const strictParser = new CSVParser({ comment: '#', strict: true })
		const strictFault = captureError(() => strictParser.parse('a,b\n1\n# note,"x\nignored'))
		expect(isCSVError(strictFault) && strictFault.code).toBe('RAGGED_ROW')
		expect(strictParser.parse('\n2,3\n')).toEqual([{ a: '2', b: '3' }])

		const writer = new CSVWriter({ columns: ['a', 'b'] })
		const badWrite = captureError(() => writer.write([Object.create(null), [1]]))
		expect(isCSVError(badWrite) && badWrite.code).toBe('INVALID_OPTION')
		expect(writer.write([{ a: '2', b: 'ok' }])).toBe('a,b\r\n2,ok\r\n')
	})
})
