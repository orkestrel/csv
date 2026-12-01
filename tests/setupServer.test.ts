import { isAbsolute, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { parseMatrix, scanMatrix, scanMatrixConflicts } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import {
	CSV_AREAS,
	CSV_CONDITIONS,
	CSV_ESCAPE_STYLES,
	CSV_QUOTE_STYLES,
	CSV_RAGGED_POLICIES,
	CSV_SPOKEN_RULES,
	MATRIX_DIRECTORY,
	WORKSPACE_ROOT,
	appendMatrixConflict,
	buildCsvSubject,
	buildMatrixSubjects,
	collectCsvCases,
	dropMatrixRow,
	replaceMatrixOutcome,
	replaceMatrixRow,
	replaceMatrixWhy,
} from './setupServer.js'

const SAMPLE_MATRIX_TEXT = [
	'# Sample',
	'',
	'Whether sample rules match.',
	'',
	'## Reading',
	'',
	'- A row is one rule.',
	'',
	'## Axes',
	'',
	'| column | part      | from         |',
	'| ------ | --------- | ------------ |',
	'| mode   | condition | fast or slow |',
	'| kept   | outcome   | yes or no    |',
	'',
	'## Rules',
	'',
	'| id       | mode | kept | why           | state | today |',
	'| -------- | ---- | ---- | ------------- | ----- | ----- |',
	'| sample-1 | fast | yes  | Fast is kept. | holds |       |',
	'| sample-2 | slow | no   | Slow drops.   | holds |       |',
].join('\n')

describe('WORKSPACE_ROOT and MATRIX_DIRECTORY', () => {
	it('resolves the package root and matrix fixture directory', () => {
		expect(isAbsolute(WORKSPACE_ROOT)).toBe(true)
		expect(readFileSync(join(WORKSPACE_ROOT, 'package.json'), 'utf8')).toContain('"@orkestrel/csv"')
		expect(MATRIX_DIRECTORY).toBe(join(WORKSPACE_ROOT, 'tests', 'fixtures', 'matrices'))
	})
})

describe('local matrix mutation helpers', () => {
	const base = parseMatrix('sample', SAMPLE_MATRIX_TEXT)

	it('drops one named row and throws when absent', () => {
		const dropped = dropMatrixRow(base, 'sample-2')
		expect(dropped.rows.map((row) => row.id)).toEqual(['sample-1'])
		expect(() => dropMatrixRow(base, 'sample-99')).toThrow('Missing matrix row: sample-99')
	})

	it('replaces one named row through a transform and throws when absent', () => {
		const updated = replaceMatrixRow(base, 'sample-1', (row) => ({ ...row, state: 'out' }))
		expect(updated.rows[0]?.state).toBe('out')
		expect(() => replaceMatrixRow(base, 'sample-99', (row) => row)).toThrow(
			'Missing matrix row: sample-99',
		)
	})

	it('replaces or appends a row outcome and throws when absent', () => {
		const updated = replaceMatrixOutcome(base, 'sample-1', 'kept', 'no')
		expect(updated.rows[0]?.outcomes).toEqual([{ key: 'kept', value: 'no' }])
		const appended = replaceMatrixOutcome(base, 'sample-1', 'extra', 'ok')
		expect(appended.rows[0]?.outcomes).toEqual([
			{ key: 'kept', value: 'yes' },
			{ key: 'extra', value: 'ok' },
		])
		expect(() => replaceMatrixOutcome(base, 'sample-99', 'kept', 'no')).toThrow(
			'Missing matrix row: sample-99',
		)
	})

	it('replaces a row rationale and throws when absent', () => {
		const updated = replaceMatrixWhy(base, 'sample-1', 'Updated rationale.')
		expect(updated.rows[0]?.why).toBe('Updated rationale.')
		expect(() => replaceMatrixWhy(base, 'sample-99', 'x')).toThrow('Missing matrix row: sample-99')
	})

	it('appends a conflicting duplicate row and triggers static conflict detection', () => {
		const conflicted = appendMatrixConflict(base, 'sample-1', 'kept', 'no')
		expect(scanMatrix(base)).toEqual([])
		expect(scanMatrixConflicts(conflicted.rows, 'ruled')).toHaveLength(1)
		expect(() => appendMatrixConflict(base, 'sample-99', 'kept', 'no')).toThrow(
			'Missing matrix row: sample-99',
		)
	})

	it('builds the Cartesian product of condition axes', () => {
		expect(buildMatrixSubjects({})).toEqual([{}])
		expect(buildMatrixSubjects({ a: [1, 2], b: ['x', 'y'] })).toEqual([
			{ a: 1, b: 'x' },
			{ a: 1, b: 'y' },
			{ a: 2, b: 'x' },
			{ a: 2, b: 'y' },
		])
	})
})

describe('CSV matrix helpers and catalogs', () => {
	it('builds complete subjects with defaults and overrides', () => {
		expect(buildCsvSubject({ area: 'render', quotes: 'always' })).toEqual({
			area: 'render',
			escape: 'na',
			quotes: 'always',
			ragged: 'na',
			header: 'na',
			strict: 'na',
			condition: 'plainText',
			flag: 'na',
		})
	})

	it('collects non-empty real-implementation cases across every area', () => {
		const cases = collectCsvCases()
		expect(cases.length).toBeGreaterThanOrEqual(30)
		expect(new Set(cases.map((entry) => entry.subject.area))).toEqual(new Set(CSV_AREAS))
		expect(CSV_ESCAPE_STYLES).toEqual(['double', 'backslash'])
		expect(CSV_QUOTE_STYLES).toEqual(['minimal', 'always', 'nonnumeric'])
		expect(CSV_RAGGED_POLICIES).toEqual(['collect', 'pad', 'error'])
		expect(CSV_CONDITIONS.length).toBe(23)
		expect(CSV_SPOKEN_RULES.length).toBeGreaterThan(0)
	})
})
