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
	STREAM_CAPS,
	STREAM_ESCAPES,
	STREAM_EVENTS,
	STREAM_PREFIXES,
	STREAM_SPOKEN_RULES,
	STREAM_STATES,
	STREAM_TOKENS,
	STREAM_TRANSITION_OPTIONS,
	WORKSPACE_ROOT,
	applyStreamEvent,
	buildCsvSubject,
	buildStreamSubject,
	collectCsvCases,
	collectStreamCases,
	createStreamParserInState,
} from './setupServer.js'

describe('WORKSPACE_ROOT', () => {
	it('resolves the package root containing @orkestrel/csv', () => {
		expect(isAbsolute(WORKSPACE_ROOT)).toBe(true)
		expect(readFileSync(join(WORKSPACE_ROOT, 'package.json'), 'utf8')).toContain('"@orkestrel/csv"')
	})
})

describe('MATRIX_DIRECTORY', () => {
	it('points inside tests/fixtures/matrices under WORKSPACE_ROOT', () => {
		expect(MATRIX_DIRECTORY).toBe(join(WORKSPACE_ROOT, 'tests', 'fixtures', 'matrices'))
	})
})

describe('CSV_AREAS', () => {
	it('lists every decision area in the csv matrix', () => {
		expect(CSV_AREAS).toEqual(['tokenize', 'header', 'ragged', 'strict', 'dialect', 'render'])
	})
})

describe('CSV_ESCAPE_STYLES', () => {
	it('lists both CSV escape styles', () => {
		expect(CSV_ESCAPE_STYLES).toEqual(['double', 'backslash'])
	})
})

describe('CSV_QUOTE_STYLES', () => {
	it('lists all three CSV quote styles', () => {
		expect(CSV_QUOTE_STYLES).toEqual(['minimal', 'always', 'nonnumeric'])
	})
})

describe('CSV_RAGGED_POLICIES', () => {
	it('lists all three ragged-row policies', () => {
		expect(CSV_RAGGED_POLICIES).toEqual(['collect', 'pad', 'error'])
	})
})

describe('CSV_CONDITIONS', () => {
	it('lists every condition token modeled by csv.md', () => {
		expect(CSV_CONDITIONS).toEqual([
			'doubledQuote',
			'backslashQuote',
			'unterminatedQuote',
			'postCloseChar',
			'unquotedQuote',
			'duplicateHeader',
			'emptyHeader',
			'positionalHeader',
			'shortRow',
			'longRow',
			'exactRow',
			'blankLine',
			'whitespaceLine',
			'commentLine',
			'leadingBom',
			'trailingNewline',
			'limitExceeded',
			'invalidOption',
			'delimiterInField',
			'plainText',
			'plainNumber',
			'formulaText',
			'signedNumber',
		])
	})
})

describe('CSV_SPOKEN_RULES', () => {
	it('pairs prose phrases with the condition columns that ground them', () => {
		expect(CSV_SPOKEN_RULES.map(([, columns]) => columns)).toEqual([
			['escape'],
			['header'],
			['ragged'],
			['strict'],
			['quotes'],
			['flag'],
		])
	})
})

describe('buildCsvSubject', () => {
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
})

describe('collectCsvCases', () => {
	it('collects real-implementation cases across every declared CSV area and condition', () => {
		const cases = collectCsvCases()
		expect(new Set(cases.map((entry) => entry.subject.area))).toEqual(new Set(CSV_AREAS))
		expect(new Set(cases.map((entry) => entry.subject.condition))).toEqual(new Set(CSV_CONDITIONS))
		expect(cases.map((entry) => entry.label)).toContain('dialect/invalidOption')
	})
})

describe('STREAM_STATES', () => {
	it('lists all 16 CSVParserState lifecycle members', () => {
		expect(STREAM_STATES).toEqual([
			'idle',
			'commentHead',
			'comment',
			'fieldStart',
			'unquoted',
			'quoted',
			'quotedEscape',
			'quoteClose',
			'discardingCommentHead',
			'discardingComment',
			'discardingFieldStart',
			'discarding',
			'discardingQuoted',
			'discardingQuotedEscape',
			'discardingQuoteClose',
			'stopped',
		])
	})
})

describe('STREAM_EVENTS', () => {
	it('lists every input and lifecycle event in stream.md', () => {
		expect(STREAM_EVENTS).toEqual([
			'emptyChunk',
			'nonString',
			'commentChar',
			'quoteChar',
			'backslash',
			'delimiter',
			'plainChar',
			'lineBreak',
			'recordCapBreak',
			'limitOverflow',
			'flush',
			'clear',
		])
	})
})

describe('STREAM_PREFIXES', () => {
	it('lists comment prefix match states', () => {
		expect(STREAM_PREFIXES).toEqual(['match', 'full', 'miss'])
	})
})

describe('STREAM_ESCAPES', () => {
	it('lists escape modes modeled in stream.md', () => {
		expect(STREAM_ESCAPES).toEqual(['double', 'backslash'])
	})
})

describe('STREAM_CAPS', () => {
	it('lists lookahead cap positions modeled in stream.md', () => {
		expect(STREAM_CAPS).toEqual(['open', 'eof'])
	})
})

describe('STREAM_TOKENS', () => {
	it('lists incoming single-token classes modeled for limitOverflow', () => {
		expect(STREAM_TOKENS).toEqual(['plain', 'delimiter', 'quote', 'backslash', 'comment'])
	})
})

describe('STREAM_SPOKEN_RULES', () => {
	it('grounds prose phrases in their condition columns', () => {
		expect(STREAM_SPOKEN_RULES.map(([, columns]) => columns)).toEqual([
			['event'],
			['event'],
			['event'],
			['event'],
			['from', 'event'],
			['from', 'event'],
			['escape'],
		])
	})
})

describe('STREAM_TRANSITION_OPTIONS', () => {
	it('configures states, events, initial state, and prefix/escape/cap/token guard tuples', () => {
		expect(STREAM_TRANSITION_OPTIONS.initial).toEqual(['idle'])
		expect(STREAM_TRANSITION_OPTIONS.states).toEqual(STREAM_STATES)
		expect(STREAM_TRANSITION_OPTIONS.events).toEqual(STREAM_EVENTS)
		expect(STREAM_TRANSITION_OPTIONS.guards).toContainEqual({
			prefix: 'match',
			escape: 'double',
			cap: 'open',
			token: 'plain',
		})
	})
})

describe('buildStreamSubject', () => {
	it('builds complete subjects for stream matrix queries', () => {
		expect(buildStreamSubject({ from: 'quoted', event: 'flush' })).toEqual({
			from: 'quoted',
			event: 'flush',
			prefix: 'match',
			escape: 'double',
			cap: 'open',
			token: 'plain',
		})
	})
})

describe('createStreamParserInState', () => {
	it('constructs a live CSVParser positioned cleanly in requested states', () => {
		expect(createStreamParserInState('commentHead', 'double', 'commentChar', 'match').state).toBe(
			'commentHead',
		)
		expect(
			createStreamParserInState('discardingCommentHead', 'double', 'commentChar', 'match').state,
		).toBe('discardingCommentHead')
	})
})

describe('applyStreamEvent', () => {
	it('applies single-event transitions cleanly including single-token limitOverflow', () => {
		const parser = createStreamParserInState(
			'commentHead',
			'double',
			'limitOverflow',
			'match',
			'comment',
		)
		applyStreamEvent(parser, 'commentHead', 'limitOverflow', 'match', 'double', 'open', 'comment')
		expect(parser.state).toBe('discardingCommentHead')
	})
})

describe('collectStreamCases', () => {
	it('drives real CSVParser instances across every stream state and event', () => {
		const cases = collectStreamCases()
		expect(new Set(cases.map((entry) => entry.subject.from))).toEqual(new Set(STREAM_STATES))
		expect(new Set(cases.map((entry) => entry.subject.event))).toEqual(new Set(STREAM_EVENTS))
		expect(cases.map((entry) => entry.label)).toContain(
			'discardingCommentHead/limitOverflow/match/double/open/comment',
		)
	})
})
