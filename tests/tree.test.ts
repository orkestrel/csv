import {
	appendMatrixConflict,
	describeMatrixFinding,
	dropMatrixRow,
	filterMatrixDistinct,
	replaceMatrixOutcome,
	replaceMatrixWhy,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSpoken,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import { listMatrices, readMatrix } from '@orkestrel/test/server'
import { describe, expect, it } from 'vitest'
import {
	CSV_AREAS,
	CSV_CONDITIONS,
	CSV_ESCAPE_STYLES,
	CSV_QUOTE_STYLES,
	CSV_RAGGED_POLICIES,
	CSV_SPOKEN_RULES,
	MATRIX_DIRECTORY,
	buildCsvSubject,
	collectCsvCases,
} from './setupServer.js'

describe('the csv decision matrix', () => {
	const matrix = readMatrix(MATRIX_DIRECTORY, 'csv')

	it('registers csv.md as a structurally sound conflict-free matrix', () => {
		expect(listMatrices(MATRIX_DIRECTORY)).toEqual(['csv'])
		expect(scanMatrix(matrix).map(describeMatrixFinding)).toEqual([])
	})

	it('covers every declared catalog across condition columns', () => {
		expect(scanMatrixUnlisted(matrix, 'area', CSV_AREAS).map(describeMatrixFinding)).toEqual([])
		expect(
			scanMatrixUnlisted(matrix, 'escape', CSV_ESCAPE_STYLES).map(describeMatrixFinding),
		).toEqual([])
		expect(
			scanMatrixUnlisted(matrix, 'quotes', CSV_QUOTE_STYLES).map(describeMatrixFinding),
		).toEqual([])
		expect(
			scanMatrixUnlisted(matrix, 'ragged', CSV_RAGGED_POLICIES).map(describeMatrixFinding),
		).toEqual([])
		expect(
			scanMatrixUnlisted(matrix, 'condition', CSV_CONDITIONS).map(describeMatrixFinding),
		).toEqual([])
	})

	it('matches real csv parser and renderer behavior with zero idle rows', () => {
		const cases = filterMatrixDistinct(collectCsvCases())
		const subjects = cases.map(({ subject }) => subject)

		expect(cases.length).toBeGreaterThanOrEqual(30)
		expect(scanMatrixCases(matrix, cases, 'ruled').map(describeMatrixFinding)).toEqual([])
		expect(scanMatrixIdle(matrix, subjects, 'ruled').map(describeMatrixFinding)).toEqual([])
	})

	it('grounds every spoken rationale concept in its matching condition column', () => {
		expect(scanMatrixSpoken(matrix, CSV_SPOKEN_RULES).map(describeMatrixFinding)).toEqual([])
	})

	it('catches dropped rows, conflicting outcomes, unlisted entries, idle rows, and ungrounded prose (controls)', () => {
		const cases = filterMatrixDistinct(collectCsvCases())
		const subjects = cases.map(({ subject }) => subject)

		expect(scanMatrixCases(dropMatrixRow(matrix, 'csv-1'), cases, 'ruled').length).toBeGreaterThan(
			0,
		)
		expect(
			scanMatrixCases(replaceMatrixOutcome(matrix, 'csv-1', 'behavior', 'badQuote'), cases, 'ruled')
				.length,
		).toBeGreaterThan(0)
		expect(scanMatrix(appendMatrixConflict(matrix, 'csv-1', 'behavior', 'badQuote')).length).toBe(2)
		expect(scanMatrixUnlisted(matrix, 'escape', [...CSV_ESCAPE_STYLES, 'custom'])).toHaveLength(1)
		expect(
			scanMatrixIdle(
				matrix,
				subjects.filter((subject) => subject.condition !== 'invalidOption'),
				'ruled',
			).map((finding) => finding.id),
		).toEqual(['csv-30'])
		expect(
			scanMatrixSpoken(
				replaceMatrixWhy(matrix, 'csv-5', 'An unclosed quote uses the escape style.'),
				CSV_SPOKEN_RULES,
			).map((finding) => finding.id),
		).toEqual(['csv-5'])
		expect(
			scanMatrixCases(
				matrix,
				[{ label: 'planted', subject: buildCsvSubject({ condition: 'unknown' }), observed: {} }],
				'ruled',
			).length,
		).toBeGreaterThan(0)
	})
})
