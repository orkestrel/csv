import { isAbsolute, join } from 'node:path'
import { readFileSync } from 'node:fs'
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
	buildCsvSubject,
	collectCsvCases,
} from './setupServer.js'

describe('WORKSPACE_ROOT and MATRIX_DIRECTORY', () => {
	it('resolves the package root and matrix fixture directory', () => {
		expect(isAbsolute(WORKSPACE_ROOT)).toBe(true)
		expect(readFileSync(join(WORKSPACE_ROOT, 'package.json'), 'utf8')).toContain('"@orkestrel/csv"')
		expect(MATRIX_DIRECTORY).toBe(join(WORKSPACE_ROOT, 'tests', 'fixtures', 'matrices'))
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
