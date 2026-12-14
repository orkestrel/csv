import {
	appendMatrixConflict,
	describeMatrixFinding,
	dropMatrixRow,
	filterMatrixDistinct,
	replaceMatrixOutcome,
	replaceMatrixRow,
	replaceMatrixWhy,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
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
	STREAM_CAPS,
	STREAM_ESCAPES,
	STREAM_EVENTS,
	STREAM_PREFIXES,
	STREAM_SPOKEN_RULES,
	STREAM_STATES,
	STREAM_TOKENS,
	STREAM_TRANSITION_OPTIONS,
	buildCsvSubject,
	buildStreamSubject,
	collectCsvCases,
	collectStreamCases,
} from './setupServer.js'

describe('the csv decision matrix', () => {
	const matrix = readMatrix(MATRIX_DIRECTORY, 'csv')

	it('registers csv.md and stream.md as structurally sound conflict-free matrices', () => {
		expect(listMatrices(MATRIX_DIRECTORY)).toEqual(['csv', 'stream'])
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

	it('matches real csv parser and renderer behavior with zero silent outcomes or idle rows', () => {
		const cases = filterMatrixDistinct(collectCsvCases())
		const subjects = cases.map(({ subject }) => subject)

		expect(new Set(subjects.map((subject) => subject.condition))).toEqual(new Set(CSV_CONDITIONS))
		expect(scanMatrixSilent(matrix, subjects, 'behavior', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'errorCode', 'ruled')).toEqual([])
		expect(scanMatrixCases(matrix, cases, 'ruled').map(describeMatrixFinding)).toEqual([])
		expect(scanMatrixIdle(matrix, subjects, 'ruled').map(describeMatrixFinding)).toEqual([])
	})

	it('grounds every spoken rationale concept in its matching condition column', () => {
		expect(scanMatrixSpoken(matrix, CSV_SPOKEN_RULES).map(describeMatrixFinding)).toEqual([])
	})

	it('catches dropped rows, silent outcomes, conflicting outcomes, unlisted entries, idle rows, and ungrounded prose (controls)', () => {
		const cases = filterMatrixDistinct(collectCsvCases())
		const subjects = cases.map(({ subject }) => subject)

		expect(
			scanMatrixCases(dropMatrixRow(matrix, 'csv-1'), cases, 'ruled').some((finding) =>
				finding.detail.includes('tokenize/double/doubledQuote'),
			),
		).toBe(true)
		expect(
			scanMatrixSilent(
				matrix,
				[...subjects, buildCsvSubject({ condition: 'unknown' })],
				'behavior',
				'ruled',
			).some((finding) => finding.detail.includes('behavior')),
		).toBe(true)
		expect(
			scanMatrixSilent(
				matrix,
				[...subjects, buildCsvSubject({ condition: 'unknown' })],
				'errorCode',
				'ruled',
			).some((finding) => finding.detail.includes('errorCode')),
		).toBe(true)
		expect(
			scanMatrixCases(
				replaceMatrixOutcome(matrix, 'csv-1', 'behavior', 'badQuote'),
				cases,
				'ruled',
			).map((finding) => finding.id),
		).toContain('csv-1')
		expect(
			scanMatrix(appendMatrixConflict(matrix, 'csv-1', 'behavior', 'badQuote')).map((finding) => [
				finding.id,
				finding.rule,
			]),
		).toEqual([
			['csv-1', 'conflict'],
			['csv-1', 'conflict'],
		])
		expect(
			scanMatrixUnlisted(matrix, 'escape', [...CSV_ESCAPE_STYLES, 'custom']).map((finding) => [
				finding.id,
				finding.detail,
			]),
		).toEqual([['custom', 'no row names it as a escape']])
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
			).map((finding) => [finding.id, finding.rule]),
		).toEqual([['csv', 'outcome']])
	})
})

describe('the streaming parser state-transition matrix', () => {
	const stream = readMatrix(MATRIX_DIRECTORY, 'stream')

	it('passes structural scan and proves completeness, determinism, reachability, sink freedom, and live parser parity', () => {
		const streamCases = filterMatrixDistinct(collectStreamCases())
		const streamSubjects = streamCases.map(({ subject }) => subject)

		expect(scanMatrix(stream).map(describeMatrixFinding)).toEqual([])
		expect(
			scanMatrixTransitions(stream, STREAM_TRANSITION_OPTIONS).map(describeMatrixFinding),
		).toEqual([])
		expect(scanMatrixUnlisted(stream, 'from', STREAM_STATES).map(describeMatrixFinding)).toEqual([])
		expect(scanMatrixUnlisted(stream, 'event', STREAM_EVENTS).map(describeMatrixFinding)).toEqual(
			[],
		)
		expect(
			scanMatrixUnlisted(stream, 'prefix', STREAM_PREFIXES).map(describeMatrixFinding),
		).toEqual([])
		expect(scanMatrixUnlisted(stream, 'escape', STREAM_ESCAPES).map(describeMatrixFinding)).toEqual(
			[],
		)
		expect(scanMatrixUnlisted(stream, 'cap', STREAM_CAPS).map(describeMatrixFinding)).toEqual([])
		expect(scanMatrixUnlisted(stream, 'token', STREAM_TOKENS).map(describeMatrixFinding)).toEqual(
			[],
		)
		expect(scanMatrixSpoken(stream, STREAM_SPOKEN_RULES).map(describeMatrixFinding)).toEqual([])
		expect(scanMatrixSilent(stream, streamSubjects, 'to', 'ruled')).toEqual([])
		expect(scanMatrixCases(stream, streamCases, 'ruled').map(describeMatrixFinding)).toEqual([])
		expect(scanMatrixIdle(stream, streamSubjects, 'ruled').map(describeMatrixFinding)).toEqual([])
	})

	it('catches dropped transition rows, planted conflicts, unreachable states, case drift, and ungrounded prose (controls)', () => {
		const streamCases = filterMatrixDistinct(collectStreamCases())

		expect(
			scanMatrixTransitions(dropMatrixRow(stream, 'stream-1'), STREAM_TRANSITION_OPTIONS).some(
				(finding) => finding.detail.includes('idle'),
			),
		).toBe(true)
		expect(
			scanMatrixTransitions(
				appendMatrixConflict(stream, 'stream-1', 'to', 'quoted'),
				STREAM_TRANSITION_OPTIONS,
			).some((finding) => finding.detail.includes('conflicting transitions')),
		).toBe(true)
		expect(
			scanMatrixTransitions(stream, {
				...STREAM_TRANSITION_OPTIONS,
				states: [...STREAM_STATES, 'orphan'],
			}).some((finding) => finding.detail.includes('state is unreachable from initial')),
		).toBe(true)
		expect(
			scanMatrixCases(
				replaceMatrixOutcome(stream, 'stream-1', 'to', 'quoted'),
				streamCases,
				'ruled',
			).map((finding) => finding.id),
		).toContain('stream-1')
		expect(
			scanMatrixCases(
				stream,
				[
					{
						label: 'planted-stream',
						subject: buildStreamSubject({ from: 'orphan' }),
						observed: {},
					},
				],
				'ruled',
			).map((finding) => [finding.id, finding.rule]),
		).toEqual([['stream', 'outcome']])
		expect(
			scanMatrixSpoken(
				replaceMatrixWhy(
					replaceMatrixRow(stream, 'stream-1', (row) => ({
						...row,
						checks: row.checks.filter((check) => check.field !== 'event'),
					})),
					'stream-1',
					'Handles empty chunk without event check.',
				),
				STREAM_SPOKEN_RULES,
			).some((finding) => finding.id === 'stream-1' && finding.rule === 'condition'),
		).toBe(true)
	})
})
