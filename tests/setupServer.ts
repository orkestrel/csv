import type { MatrixCase, MatrixSubject, MatrixTransitionOptions } from '@orkestrel/test'
import type {
	CSVParserInterface,
	CSVParserState,
	EscapeStyle,
	QuoteStyle,
	RaggedPolicy,
} from '@src/core'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureError, resolveRoot } from '@orkestrel/test'
import {
	CSVParser,
	buildRow,
	deriveHeader,
	isCSVError,
	parseCSV,
	renderCSV,
	resolveParseOptions,
	scanQuoted,
	scanRecords,
} from '@src/core'

/** Holds the absolute workspace root every path in this module resolves against. */
export const WORKSPACE_ROOT = fileURLToPath(resolveRoot(import.meta))

/** Holds the directory storing test-only Markdown decision matrices. */
export const MATRIX_DIRECTORY = join(WORKSPACE_ROOT, 'tests', 'fixtures', 'matrices')

/** Lists every rule area modeled by `tests/fixtures/matrices/csv.md`. */
export const CSV_AREAS: readonly string[] = Object.freeze([
	'tokenize',
	'header',
	'ragged',
	'strict',
	'dialect',
	'render',
])

/** Lists every {@link EscapeStyle} modeled by `tests/fixtures/matrices/csv.md`. */
export const CSV_ESCAPE_STYLES: readonly EscapeStyle[] = Object.freeze(['double', 'backslash'])

/** Lists every {@link QuoteStyle} modeled by `tests/fixtures/matrices/csv.md`. */
export const CSV_QUOTE_STYLES: readonly QuoteStyle[] = Object.freeze([
	'minimal',
	'always',
	'nonnumeric',
])

/** Lists every {@link RaggedPolicy} modeled by `tests/fixtures/matrices/csv.md`. */
export const CSV_RAGGED_POLICIES: readonly RaggedPolicy[] = Object.freeze([
	'collect',
	'pad',
	'error',
])

/** Lists every condition identifier covered by `tests/fixtures/matrices/csv.md`. */
export const CSV_CONDITIONS: readonly string[] = Object.freeze([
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

/** Pairs prose concepts in `why` cells with the condition columns that ground them. */
export const CSV_SPOKEN_RULES: ReadonlyArray<readonly [RegExp, readonly string[]]> = Object.freeze([
	[/\bescape style\b/u, ['escape']],
	[/\bheader (?:enabled|disabled)\b/u, ['header']],
	[/\bragged (?:collect|pad|error)\b/u, ['ragged']],
	[/\bstrict is (?:true|false)\b/u, ['strict']],
	[/\bquote style|\b(?:minimal|always|nonnumeric) quotes\b/u, ['quotes']],
	[/\bsanitize (?:enabled|disabled)\b|\bblanks (?:enabled|disabled)\b/u, ['flag']],
])

/** Builds a complete {@link MatrixSubject} for `tests/fixtures/matrices/csv.md`. */
export function buildCsvSubject(fields: Partial<MatrixSubject>): MatrixSubject {
	return {
		area: 'tokenize',
		escape: 'na',
		quotes: 'na',
		ragged: 'na',
		header: 'na',
		strict: 'na',
		condition: 'plainText',
		flag: 'na',
		...fields,
	}
}

/** Observes real `csv` parser/renderer behavior across every rule in `tests/fixtures/matrices/csv.md`. */
export function collectCsvCases(): readonly MatrixCase[] {
	const start = { offset: 0, line: 1, column: 1 }
	const cases: MatrixCase[] = []

	// Tokenize cases
	for (const escape of CSV_ESCAPE_STYLES) {
		const doubled = scanQuoted('"a""b"', start, resolveParseOptions({ escape }))
		cases.push({
			label: `tokenize/${escape}/doubledQuote`,
			subject: buildCsvSubject({ area: 'tokenize', escape, condition: 'doubledQuote' }),
			observed: {
				behavior: doubled.errors[0]?.code === 'BAD_QUOTE' ? 'badQuote' : 'unescaped',
				errorCode: doubled.errors[0]?.code ?? 'clear',
			},
		})

		const backslashed = scanQuoted('"a\\"b\\\\c"', start, resolveParseOptions({ escape }))
		cases.push({
			label: `tokenize/${escape}/backslashQuote`,
			subject: buildCsvSubject({ area: 'tokenize', escape, condition: 'backslashQuote' }),
			observed: {
				behavior: backslashed.errors[0]?.code === 'BAD_QUOTE' ? 'badQuote' : 'unescaped',
				errorCode: backslashed.errors[0]?.code ?? 'clear',
			},
		})
	}

	const unterminated = scanRecords('a,"unterminated')
	cases.push({
		label: 'tokenize/unterminatedQuote',
		subject: buildCsvSubject({ area: 'tokenize', condition: 'unterminatedQuote' }),
		observed: {
			behavior:
				unterminated.errors[0]?.code === 'UNTERMINATED_QUOTE' ? 'unterminated' : 'unexpected',
			errorCode: unterminated.errors[0]?.code ?? 'clear',
		},
	})

	const postClose = scanQuoted('"ab"c,x', start, resolveParseOptions())
	cases.push({
		label: 'tokenize/postCloseChar',
		subject: buildCsvSubject({ area: 'tokenize', condition: 'postCloseChar' }),
		observed: {
			behavior: postClose.errors[0]?.code === 'BAD_QUOTE' ? 'badQuote' : 'unexpected',
			errorCode: postClose.errors[0]?.code ?? 'clear',
		},
	})

	const unquoted = scanRecords('a"b,c')
	cases.push({
		label: 'tokenize/unquotedQuote',
		subject: buildCsvSubject({ area: 'tokenize', condition: 'unquotedQuote' }),
		observed: {
			behavior: unquoted.errors[0]?.code === 'BAD_QUOTE' ? 'badQuote' : 'unexpected',
			errorCode: unquoted.errors[0]?.code ?? 'clear',
		},
	})

	// Header cases
	const dupHeader = deriveHeader(
		scanRecords('id,id\n1,2').records,
		resolveParseOptions({ header: true }),
	)
	cases.push({
		label: 'header/yes/duplicateHeader',
		subject: buildCsvSubject({ area: 'header', header: 'yes', condition: 'duplicateHeader' }),
		observed: {
			behavior: dupHeader.columns[1] === 'id_2' ? 'disambiguated' : 'raw',
			errorCode: dupHeader.errors[0]?.code ?? 'clear',
		},
	})

	const blankHeader = deriveHeader(
		scanRecords(',b\n1,2').records,
		resolveParseOptions({ header: true }),
	)
	cases.push({
		label: 'header/yes/emptyHeader',
		subject: buildCsvSubject({ area: 'header', header: 'yes', condition: 'emptyHeader' }),
		observed: {
			behavior: blankHeader.columns[0] === 'column1' ? 'disambiguated' : 'raw',
			errorCode: blankHeader.errors[0]?.code ?? 'clear',
		},
	})

	const posHeader = deriveHeader(
		scanRecords('1,2\n1,2,3').records,
		resolveParseOptions({ header: false }),
	)
	cases.push({
		label: 'header/no/positionalHeader',
		subject: buildCsvSubject({ area: 'header', header: 'no', condition: 'positionalHeader' }),
		observed: {
			behavior: posHeader.columns.join(',') === 'column1,column2,column3' ? 'positional' : 'other',
			errorCode: posHeader.errors[0]?.code ?? 'clear',
		},
	})

	// Ragged cases
	const shortRecord = scanRecords('1,2').records[0]
	const longRecord = scanRecords('1,2,3,4').records[0]
	const exactRecord = scanRecords('1,2').records[0]
	if (shortRecord === undefined || longRecord === undefined || exactRecord === undefined) {
		throw new Error('Failed to build ragged baseline records')
	}

	for (const ragged of CSV_RAGGED_POLICIES) {
		const shortResult = buildRow(shortRecord, ['a', 'b', 'c'], resolveParseOptions({ ragged }))
		cases.push({
			label: `ragged/${ragged}/shortRow`,
			subject: buildCsvSubject({ area: 'ragged', ragged, condition: 'shortRow' }),
			observed: {
				behavior: shortResult.row === undefined ? 'dropped' : 'padded',
				errorCode: shortResult.error?.code ?? 'clear',
			},
		})

		const longResult = buildRow(longRecord, ['a', 'b', 'c'], resolveParseOptions({ ragged }))
		cases.push({
			label: `ragged/${ragged}/longRow`,
			subject: buildCsvSubject({ area: 'ragged', ragged, condition: 'longRow' }),
			observed: {
				behavior: longResult.row === undefined ? 'dropped' : 'truncated',
				errorCode: longResult.error?.code ?? 'clear',
			},
		})
	}

	const exactResult = buildRow(exactRecord, ['a', 'b'], resolveParseOptions())
	cases.push({
		label: 'ragged/exactRow',
		subject: buildCsvSubject({ area: 'ragged', condition: 'exactRow' }),
		observed: {
			behavior: exactResult.row !== undefined && exactResult.error === undefined ? 'kept' : 'other',
			errorCode: exactResult.error?.code ?? 'clear',
		},
	})

	// Strict cases
	const strictInputs: ReadonlyArray<readonly [string, string]> = [
		['shortRow', 'a,b,c\n1,2'],
		['unterminatedQuote', 'a,b\nc,"unterminated'],
		['duplicateHeader', 'id,id\n1,2'],
	]
	for (const [condition, input] of strictInputs) {
		const caught = captureError(() => parseCSV(input, { strict: true }))
		const thrownCode = isCSVError(caught) ? caught.code : 'clear'
		cases.push({
			label: `strict/yes/${condition}`,
			subject: buildCsvSubject({ area: 'strict', strict: 'yes', condition }),
			observed: {
				behavior: isCSVError(caught) ? 'thrown' : 'collected',
				errorCode: thrownCode,
			},
		})

		const collected = parseCSV(input, { strict: false })
		cases.push({
			label: `strict/no/${condition}`,
			subject: buildCsvSubject({ area: 'strict', strict: 'no', condition }),
			observed: {
				behavior: collected.errors.length > 0 ? 'collected' : 'clear',
				errorCode: collected.errors[0]?.code ?? 'clear',
			},
		})
	}

	// Dialect cases
	const blanksKept = scanRecords('a,b\n\nc,d', { blanks: true })
	cases.push({
		label: 'dialect/blankLine/true',
		subject: buildCsvSubject({ area: 'dialect', condition: 'blankLine', flag: true }),
		observed: {
			behavior: blanksKept.records.length === 3 ? 'kept' : 'omitted',
			errorCode: blanksKept.errors[0]?.code ?? 'clear',
		},
	})

	const blanksOmitted = scanRecords('a,b\n\nc,d', { blanks: false })
	cases.push({
		label: 'dialect/blankLine/false',
		subject: buildCsvSubject({ area: 'dialect', condition: 'blankLine', flag: false }),
		observed: {
			behavior: blanksOmitted.records.length === 2 ? 'omitted' : 'kept',
			errorCode: blanksOmitted.errors[0]?.code ?? 'clear',
		},
	})

	const wsLine = scanRecords('a,b\n   \nc,d', { blanks: false })
	cases.push({
		label: 'dialect/whitespaceLine/false',
		subject: buildCsvSubject({ area: 'dialect', condition: 'whitespaceLine', flag: false }),
		observed: {
			behavior: wsLine.records.length === 3 ? 'kept' : 'omitted',
			errorCode: wsLine.errors[0]?.code ?? 'clear',
		},
	})

	const commentScan = scanRecords('#note\na,b\n1,2', { comment: '#' })
	cases.push({
		label: 'dialect/commentLine',
		subject: buildCsvSubject({ area: 'dialect', condition: 'commentLine' }),
		observed: {
			behavior: commentScan.records.length === 2 ? 'skipped' : 'kept',
			errorCode: commentScan.errors[0]?.code ?? 'clear',
		},
	})

	const bomScan = scanRecords('\uFEFFa,b\n1,2')
	cases.push({
		label: 'dialect/leadingBom',
		subject: buildCsvSubject({ area: 'dialect', condition: 'leadingBom' }),
		observed: {
			behavior: bomScan.records[0]?.fields[0]?.value === 'a' ? 'stripped' : 'kept',
			errorCode: bomScan.errors[0]?.code ?? 'clear',
		},
	})

	const trailing = scanRecords('a,b\n1,2\n')
	const noTrailing = scanRecords('a,b\n1,2')
	cases.push({
		label: 'dialect/trailingNewline',
		subject: buildCsvSubject({ area: 'dialect', condition: 'trailingNewline' }),
		observed: {
			behavior: trailing.records.length === noTrailing.records.length ? 'ignored' : 'kept',
			errorCode: trailing.errors[0]?.code ?? 'clear',
		},
	})

	const limited = parseCSV('h\na\nb\nc', { limit: 2 })
	cases.push({
		label: 'dialect/limitExceeded',
		subject: buildCsvSubject({ area: 'dialect', condition: 'limitExceeded' }),
		observed: {
			behavior: limited.table.rows.length === 2 ? 'omitted' : 'kept',
			errorCode: limited.errors[0]?.code ?? 'clear',
		},
	})

	const badDelim = captureError(() => resolveParseOptions({ delimiter: 'xx' }))
	const emptyComment = captureError(() => resolveParseOptions({ comment: '' }))
	const negativeLimit = captureError(() => resolveParseOptions({ limit: -1 }))
	const allInvalidOption =
		isCSVError(badDelim) &&
		badDelim.code === 'INVALID_OPTION' &&
		isCSVError(emptyComment) &&
		emptyComment.code === 'INVALID_OPTION' &&
		isCSVError(negativeLimit) &&
		negativeLimit.code === 'INVALID_OPTION'
	cases.push({
		label: 'dialect/invalidOption',
		subject: buildCsvSubject({ area: 'dialect', condition: 'invalidOption' }),
		observed: {
			behavior: allInvalidOption ? 'rejected' : 'accepted',
			errorCode: allInvalidOption ? 'INVALID_OPTION' : 'clear',
		},
	})

	// Render cases
	for (const quotes of CSV_QUOTE_STYLES) {
		const delimOut = renderCSV([{ a: 'x,y' }], { header: false, quotes })
		const quoteOut = renderCSV([{ a: 'x"y' }], { header: false, quotes })
		const crOut = renderCSV([{ a: 'x\ry' }], { header: false, quotes })
		const lfOut = renderCSV([{ a: 'x\ny' }], { header: false, quotes })
		cases.push({
			label: `render/${quotes}/delimiterInField`,
			subject: buildCsvSubject({ area: 'render', quotes, condition: 'delimiterInField' }),
			observed: {
				behavior:
					delimOut === '"x,y"' && quoteOut === '"x""y"' && crOut === '"x\ry"' && lfOut === '"x\ny"'
						? 'quoted'
						: 'plain',
				errorCode: 'clear',
			},
		})

		const textOut = renderCSV([{ a: 'hello' }], { header: false, quotes })
		cases.push({
			label: `render/${quotes}/plainText`,
			subject: buildCsvSubject({ area: 'render', quotes, condition: 'plainText' }),
			observed: {
				behavior: textOut === '"hello"' ? 'quoted' : 'plain',
				errorCode: 'clear',
			},
		})

		const numOut = renderCSV([{ a: '42' }], { header: false, quotes })
		cases.push({
			label: `render/${quotes}/plainNumber`,
			subject: buildCsvSubject({ area: 'render', quotes, condition: 'plainNumber' }),
			observed: {
				behavior: numOut === '"42"' ? 'quoted' : 'plain',
				errorCode: 'clear',
			},
		})
	}

	const sanitizedFormula = renderCSV([{ a: '=SUM(A1)' }], { header: false, sanitize: true })
	cases.push({
		label: 'render/formulaText/sanitize-true',
		subject: buildCsvSubject({ area: 'render', condition: 'formulaText', flag: true }),
		observed: {
			behavior: sanitizedFormula === "'=SUM(A1)" ? 'prefixed' : 'literal',
			errorCode: 'clear',
		},
	})

	const unsanitizedFormula = renderCSV([{ a: '=SUM(A1)' }], { header: false, sanitize: false })
	cases.push({
		label: 'render/formulaText/sanitize-false',
		subject: buildCsvSubject({ area: 'render', condition: 'formulaText', flag: false }),
		observed: {
			behavior: unsanitizedFormula === '=SUM(A1)' ? 'literal' : 'prefixed',
			errorCode: 'clear',
		},
	})

	const signedNum = renderCSV([{ a: '+3.14' }], { header: false, sanitize: true })
	cases.push({
		label: 'render/signedNumber/sanitize-true',
		subject: buildCsvSubject({ area: 'render', condition: 'signedNumber', flag: true }),
		observed: {
			behavior: signedNum === '+3.14' ? 'literal' : 'prefixed',
			errorCode: 'clear',
		},
	})

	return cases
}

/** Lists every {@link CSVParserState} modeled by `tests/fixtures/matrices/stream.md`. */
export const STREAM_STATES: readonly CSVParserState[] = Object.freeze([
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

/** Lists every event modeled by `tests/fixtures/matrices/stream.md`. */
export const STREAM_EVENTS: readonly string[] = Object.freeze([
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

/** Lists every comment prefix match outcome modeled by `tests/fixtures/matrices/stream.md`. */
export const STREAM_PREFIXES: readonly string[] = Object.freeze(['match', 'full', 'miss'])

/** Lists every {@link EscapeStyle} modeled by `tests/fixtures/matrices/stream.md`. */
export const STREAM_ESCAPES: readonly EscapeStyle[] = Object.freeze(['double', 'backslash'])

/** Lists every lookahead window cap modeled by `tests/fixtures/matrices/stream.md`. */
export const STREAM_CAPS: readonly string[] = Object.freeze(['open', 'eof'])

/** Lists every incoming token class modeled by `tests/fixtures/matrices/stream.md` for `limitOverflow`. */
export const STREAM_TOKENS: readonly string[] = Object.freeze([
	'plain',
	'delimiter',
	'quote',
	'backslash',
	'comment',
])

/** Pairs prose concepts in `stream.md` `why` cells with their condition columns. */
export const STREAM_SPOKEN_RULES: ReadonlyArray<readonly [RegExp, readonly string[]]> =
	Object.freeze([
		[/\bempty chunk\b/u, ['event']],
		[/\bnon-string chunk\b/u, ['event']],
		[/\bflush\b/u, ['event']],
		[/\bclear\b/u, ['event']],
		[/\bcommentHead\b/u, ['from', 'event']],
		[/\bdiscardingCommentHead\b/u, ['from', 'event']],
		[/\bdouble escape\b|\bbackslash escape\b/u, ['escape']],
	])

/** Declares state-transition verification options for `tests/fixtures/matrices/stream.md`. */
export const STREAM_TRANSITION_OPTIONS: MatrixTransitionOptions = Object.freeze({
	states: [...STREAM_STATES],
	events: [...STREAM_EVENTS],
	initial: ['idle'],
	guards: [
		{ prefix: 'match', escape: 'double', cap: 'open', token: 'plain' },
		{ prefix: 'match', escape: 'double', cap: 'open', token: 'delimiter' },
		{ prefix: 'match', escape: 'double', cap: 'open', token: 'quote' },
		{ prefix: 'match', escape: 'double', cap: 'eof', token: 'quote' },
		{ prefix: 'match', escape: 'backslash', cap: 'open', token: 'quote' },
		{ prefix: 'match', escape: 'backslash', cap: 'eof', token: 'quote' },
		{ prefix: 'match', escape: 'double', cap: 'open', token: 'backslash' },
		{ prefix: 'match', escape: 'backslash', cap: 'open', token: 'backslash' },
		{ prefix: 'match', escape: 'double', cap: 'open', token: 'comment' },
		{ prefix: 'full', escape: 'double', cap: 'open', token: 'comment' },
		{ prefix: 'miss', escape: 'double', cap: 'open', token: 'comment' },
	],
})

/** Builds a complete {@link MatrixSubject} for `tests/fixtures/matrices/stream.md`. */
export function buildStreamSubject(fields: Partial<MatrixSubject>): MatrixSubject {
	return {
		from: 'idle',
		event: 'emptyChunk',
		prefix: 'match',
		escape: 'double',
		cap: 'open',
		token: 'plain',
		...fields,
	}
}

/** Constructs a live {@link CSVParser} positioned in `state` before exercising `event`. */
export function createStreamParserInState(
	state: CSVParserState,
	escape: EscapeStyle,
	event: string,
	prefix: string,
	token = 'plain',
): CSVParserInterface {
	const forCap = event === 'recordCapBreak'
	const forOverflow = event === 'limitOverflow'
	const limit = forCap ? 1 : 0
	const checkComment = event === 'commentChar' || (event === 'limitOverflow' && token === 'comment')

	switch (state) {
		case 'idle': {
			const comment =
				checkComment && prefix === 'miss' ? '@#' : checkComment && prefix === 'full' ? '#' : '##'
			const parser = new CSVParser({
				comment,
				escape,
				limit,
				...(forOverflow ? { record: { limit: 1 } } : {}),
			})
			if (forCap) parser.parse('a\n1\n')
			return parser
		}
		case 'commentHead': {
			const comment = checkComment && prefix === 'match' ? '###' : '##'
			const parser = new CSVParser({
				comment,
				escape,
				limit,
				...(forOverflow ? { record: { limit: 1 } } : {}),
			})
			if (forCap) parser.parse('a\n1\n')
			parser.parse('#')
			return parser
		}
		case 'comment': {
			const parser = new CSVParser({
				comment: '#',
				escape,
				limit,
				...(forOverflow ? { record: { limit: 2 } } : {}),
			})
			if (forCap) parser.parse('a\n1\n')
			parser.parse('#a')
			return parser
		}
		case 'fieldStart': {
			const parser = new CSVParser({
				escape,
				limit,
				...(forOverflow ? { record: { limit: 2 } } : {}),
			})
			if (forCap) parser.parse('a,b\n1,2\n')
			parser.parse('v,')
			return parser
		}
		case 'unquoted': {
			const parser = new CSVParser({
				escape,
				limit,
				...(forOverflow ? { record: { limit: 2 } } : {}),
			})
			if (forCap) parser.parse('a\n1\n')
			parser.parse('ab')
			return parser
		}
		case 'quoted': {
			const parser = new CSVParser({
				escape,
				limit,
				...(forOverflow ? { record: { limit: 2 } } : {}),
			})
			if (forCap) parser.parse('a\n1\n')
			parser.parse('"a')
			return parser
		}
		case 'quotedEscape': {
			const parser = new CSVParser({
				escape: 'backslash',
				limit,
				...(forOverflow ? { record: { limit: 3 } } : {}),
			})
			if (forCap) parser.parse('a\n1\n')
			parser.parse('"a\\')
			return parser
		}
		case 'quoteClose': {
			const parser = new CSVParser({
				escape: 'double',
				limit,
				...(forOverflow ? { record: { limit: 3 } } : {}),
			})
			if (forCap) parser.parse('a\n1\n')
			parser.parse('"a"')
			return parser
		}
		case 'discardingCommentHead': {
			const comment = checkComment && prefix === 'match' ? '####' : '###'
			const parser = new CSVParser({ comment, escape, limit, record: { limit: 1 } })
			if (forCap) parser.parse('a\n1\n')
			captureError(() => parser.parse('##'))
			return parser
		}
		case 'discardingComment': {
			const parser = new CSVParser({ comment: '#', escape, limit, record: { limit: 2 } })
			if (forCap) parser.parse('a\n1\n')
			captureError(() => parser.parse('#abc'))
			return parser
		}
		case 'discardingFieldStart': {
			const parser = new CSVParser({ escape, limit, record: { limit: 3 } })
			if (forCap) parser.parse('a,b\n1,2\n')
			captureError(() => parser.parse('abc,'))
			return parser
		}
		case 'discarding': {
			const parser = new CSVParser({ escape, limit, record: { limit: 2 } })
			if (forCap) parser.parse('a\n1\n')
			captureError(() => parser.parse('abc'))
			return parser
		}
		case 'discardingQuoted': {
			const parser = new CSVParser({ escape, limit, record: { limit: 2 } })
			if (forCap) parser.parse('a\n1\n')
			captureError(() => parser.parse('"ab'))
			return parser
		}
		case 'discardingQuotedEscape': {
			const parser = new CSVParser({ escape: 'backslash', limit, record: { limit: 2 } })
			if (forCap) parser.parse('a\n1\n')
			captureError(() => parser.parse('"a\\'))
			return parser
		}
		case 'discardingQuoteClose': {
			const parser = new CSVParser({ escape: 'double', limit, record: { limit: 2 } })
			if (forCap) parser.parse('a\n1\n')
			captureError(() => parser.parse('"a"'))
			return parser
		}
		case 'stopped': {
			const parser = new CSVParser({ escape, limit: 1 })
			parser.parse('a\n1\n2\n')
			return parser
		}
	}
}

/** Sends the input or lifecycle `event` to a live {@link CSVParser}, swallowing expected throws. */
export function applyStreamEvent(
	parser: CSVParserInterface,
	state: CSVParserState,
	event: string,
	prefix: string,
	escape: EscapeStyle,
	cap: string,
	token = 'plain',
): void {
	switch (event) {
		case 'emptyChunk':
			parser.parse('')
			return
		case 'nonString':
			captureError(() => Reflect.apply(parser.parse, parser, [42]))
			return
		case 'commentChar':
			if ((state === 'commentHead' || state === 'discardingCommentHead') && prefix === 'miss') {
				parser.parse('x')
				return
			}
			parser.parse('#')
			return
		case 'quoteChar':
			if (escape === 'double' && cap === 'open' && state === 'quoted') {
				parser.parse('""')
				return
			}
			if (escape === 'double' && cap === 'open' && state === 'discardingQuoted') {
				parser.parse('"x')
				return
			}
			parser.parse('"')
			return
		case 'backslash':
			parser.parse('\\')
			return
		case 'delimiter':
			parser.parse(',')
			return
		case 'plainChar':
			parser.parse('x')
			return
		case 'lineBreak':
		case 'recordCapBreak':
			parser.parse('\n')
			return
		case 'limitOverflow':
			switch (token) {
				case 'delimiter':
					captureError(() => parser.parse(','))
					return
				case 'quote':
					if (escape === 'double' && cap === 'open' && state === 'quoted') {
						captureError(() => parser.parse('""'))
						return
					}
					if (escape === 'double' && cap === 'open' && state === 'discardingQuoted') {
						captureError(() => parser.parse('"x'))
						return
					}
					captureError(() => parser.parse('"'))
					return
				case 'backslash':
					captureError(() => parser.parse('\\'))
					return
				case 'comment':
					if (
						(state === 'idle' || state === 'commentHead' || state === 'discardingCommentHead') &&
						prefix === 'miss'
					) {
						captureError(() => parser.parse('x'))
						return
					}
					captureError(() => parser.parse('#'))
					return
				case 'plain':
				default:
					captureError(() => parser.parse('x'))
					return
			}
		case 'flush':
			parser.flush()
			return
		case 'clear':
			parser.clear()
			return
	}
}

/** Observes real {@link CSVParser} state transitions across every case in `tests/fixtures/matrices/stream.md`. */
export function collectStreamCases(): readonly MatrixCase[] {
	const cases: MatrixCase[] = []
	for (const from of STREAM_STATES) {
		const supportedEscapes: readonly EscapeStyle[] =
			from === 'quotedEscape' || from === 'discardingQuotedEscape'
				? ['backslash']
				: from === 'quoteClose' || from === 'discardingQuoteClose'
					? ['double']
					: STREAM_ESCAPES
		for (const event of STREAM_EVENTS) {
			const tokens = event === 'limitOverflow' ? STREAM_TOKENS : ['plain']
			for (const token of tokens) {
				const prefixes =
					(event === 'commentChar' || (event === 'limitOverflow' && token === 'comment')) &&
					(from === 'idle' || from === 'commentHead' || from === 'discardingCommentHead')
						? STREAM_PREFIXES
						: ['match']
				for (const prefix of prefixes) {
					for (const escape of supportedEscapes) {
						const caps =
							(event === 'quoteChar' || (event === 'limitOverflow' && token === 'quote')) &&
							escape === 'double' &&
							(from === 'quoted' || from === 'discardingQuoted')
								? STREAM_CAPS
								: ['open']
						for (const cap of caps) {
							const parser = createStreamParserInState(from, escape, event, prefix, token)
							if (parser.state !== from) {
								throw new Error(
									`Failed to enter stream state ${from} for ${event}/${prefix}/${escape}/${cap}/${token}; got ${parser.state}`,
								)
							}
							applyStreamEvent(parser, from, event, prefix, escape, cap, token)
							cases.push({
								label: `${from}/${event}/${prefix}/${escape}/${cap}/${token}`,
								subject: buildStreamSubject({ from, event, prefix, escape, cap, token }),
								observed: { to: parser.state },
							})
						}
					}
				}
			}
		}
	}
	return cases
}
