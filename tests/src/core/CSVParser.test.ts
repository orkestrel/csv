import { BOM } from '@orkestrel/codec'
import { captureError } from '@orkestrel/test'
import { CSVParser, isCSVError, parseCSV } from '@src/core'
import { describe, expect, it } from 'vitest'
import { sliceSeededText, shapeCSVError } from '../../setup.js'

describe('CSVParser — option validation & non-string chunks', () => {
	it('throws INVALID_OPTION with known keys and cause for malformed options or proxies', () => {
		const unknownKey = captureError(() => new CSVParser(Object.assign({ extra: true })))
		expect(isCSVError(unknownKey) && unknownKey.code).toBe('INVALID_OPTION')
		expect(isCSVError(unknownKey) ? unknownKey.context?.known : undefined).toEqual([
			'delimiter',
			'quote',
			'escape',
			'header',
			'comment',
			'blanks',
			'trim',
			'ragged',
			'limit',
			'strict',
			'field',
			'record',
		])

		const badFieldLimit = captureError(() => new CSVParser({ field: { limit: 0 } }))
		expect(isCSVError(badFieldLimit) && badFieldLimit.code).toBe('INVALID_OPTION')

		const badRecordLimit = captureError(() => new CSVParser({ record: { limit: -1 } }))
		expect(isCSVError(badRecordLimit) && badRecordLimit.code).toBe('INVALID_OPTION')

		const badComment = captureError(() => new CSVParser({ comment: '' }))
		expect(isCSVError(badComment) && badComment.code).toBe('INVALID_OPTION')

		const crComment = captureError(() => new CSVParser({ comment: '#\r' }))
		expect(isCSVError(crComment) && crComment.code).toBe('INVALID_OPTION')

		const lfComment = captureError(() => new CSVParser({ comment: '#\n' }))
		expect(isCSVError(lfComment) && lfComment.code).toBe('INVALID_OPTION')

		const badProxy = new Proxy(
			{},
			{
				ownKeys() {
					throw new RangeError('trap fault')
				},
			},
		)
		const proxyErr = captureError(() => new CSVParser(badProxy))
		expect(isCSVError(proxyErr) && proxyErr.code).toBe('INVALID_OPTION')
		expect(isCSVError(proxyErr) ? proxyErr.cause : undefined).toBeInstanceOf(RangeError)
	})

	it('throws INVALID_OPTION on non-string chunk while preserving buffered fragments and columns', () => {
		const parser = new CSVParser()
		expect(parser.parse('a,b\r\n1,2\r\npartial_')).toEqual([{ a: '1', b: '2' }])
		const caught = captureError(() => Reflect.apply(parser.parse, parser, [42]))
		expect(isCSVError(caught) && caught.code).toBe('INVALID_OPTION')
		expect(parser.columns).toEqual(['a', 'b'])
		expect(parser.parse('3,4\r\n')).toEqual([{ a: 'partial_3', b: '4' }])
	})
})

describe('CSVParser — chunk-cut equivalence with parseCSV', () => {
	it('matches parseCSV across arbitrary chunk boundaries on mixed dialect features including error coordinates', () => {
		const corpus = `${BOM}# header comment\r\na,b,c\r\n# inline comment\r\n1,"two\r\nlines","say ""hi"""\r\n\r\n4,  spaced  ,six\r7,only\n8,9,10,extra\r\n`
		const expected = parseCSV(corpus, {
			comment: '#',
			trim: true,
			blanks: false,
			ragged: 'collect',
		})

		for (const seed of [1, 7, 42, 1337, 99_991]) {
			const parser = new CSVParser({
				comment: '#',
				trim: true,
				blanks: false,
				ragged: 'collect',
			})
			const actualRows = [
				...sliceSeededText(corpus, seed).flatMap((chunk) => parser.parse(chunk)),
				...parser.flush(),
			]
			expect(parser.columns).toEqual(expected.table.columns)
			expect(actualRows).toEqual(expected.table.rows)
			expect(parser.errors.map(shapeCSVError)).toEqual(expected.errors.map(shapeCSVError))
		}

		const byteParser = new CSVParser({
			comment: '#',
			trim: true,
			blanks: false,
			ragged: 'collect',
		})
		const byteRows = [
			...corpus.split('').flatMap((unit) => byteParser.parse(unit)),
			...byteParser.flush(),
		]
		expect(byteRows).toEqual(expected.table.rows)
		expect(byteParser.errors.map(shapeCSVError)).toEqual(expected.errors.map(shapeCSVError))
	})

	it('drops whitespace-only lines on fast path when trim: true and blanks: false', () => {
		const parser = new CSVParser({ trim: true, blanks: false })
		expect(parser.parse('a\n')).toEqual([])
		expect(parser.parse('  \n1\n')).toEqual([{ a: '1' }])
		expect(parser.flush()).toEqual([])

		const splitFast = new CSVParser({ trim: true, blanks: false })
		expect([
			...splitFast.parse('a\n  '),
			...splitFast.parse(' \n1\n'),
			...splitFast.flush(),
		]).toEqual([{ a: '1' }])
	})

	it('parses chunk-split comment prefixes containing delimiters or quotes without swallowing rows', () => {
		const parser = new CSVParser({ comment: '#' })
		expect([...parser.parse('a,b\n#'), ...parser.parse(',"\n1,2\n'), ...parser.flush()]).toEqual([
			{ a: '1', b: '2' },
		])
		expect(parser.errors).toEqual([])

		const quotePrefix = new CSVParser({ comment: '""', quote: '"' })
		expect([
			...quotePrefix.parse('a\n""comment,"x\n'),
			...quotePrefix.parse('"'),
			...quotePrefix.parse('ok"\n'),
			...quotePrefix.flush(),
		]).toEqual([{ a: 'ok' }])
		expect(quotePrefix.errors).toEqual([])

		const misMatch = new CSVParser({ comment: '##', quote: '#' })
		expect([...misMatch.parse('a\n#'), ...misMatch.parse('abc#\n'), ...misMatch.flush()]).toEqual([
			{ a: 'abc' },
		])
	})

	it('matches parseCSV across backslash escapes split across chunk cuts', () => {
		const corpus = 'a,b\n"x\\"y\\\\z","plain"\n1,"tail"'
		const expected = parseCSV(corpus, { escape: 'backslash' })
		const parser = new CSVParser({ escape: 'backslash' })
		const rows = [...corpus.split('').flatMap((unit) => parser.parse(unit)), ...parser.flush()]
		expect(rows).toEqual(expected.table.rows)
		expect(parser.errors).toEqual([])
	})

	it('resolves positional columns on header: false from first non-omitted record and keeps null prototypes', () => {
		const parser = new CSVParser({ header: false, ragged: 'pad' })
		expect(parser.parse('alpha,beta\r\n')).toEqual([{ column1: 'alpha', column2: 'beta' }])
		expect(parser.columns).toEqual(['column1', 'column2'])
		const second = parser.parse('only')
		expect(second).toEqual([])
		const flushed = parser.flush()
		expect(flushed).toEqual([{ column1: 'only', column2: undefined }])
		expect(Object.getPrototypeOf(flushed[0])).toBeNull()
	})
})

describe('CSVParser — limits, strict mode, flush, and clear', () => {
	it('stops scanning cleanly after ParseOptions.limit across chunks without recording subsequent errors', () => {
		const parser = new CSVParser({ limit: 1, strict: false })
		expect(parser.parse('a\n1\n2\n')).toEqual([{ a: '1' }])
		expect(parser.parse('x"y\n')).toEqual([])
		expect(parser.flush()).toEqual([])
		expect(parser.errors.map((error) => error.code)).toEqual(['LIMIT_EXCEEDED'])

		const strictParser = new CSVParser({ limit: 1, strict: true })
		const thrown = captureError(() => strictParser.parse('id\n1\n2\n'))
		expect(isCSVError(thrown) && thrown.code).toBe('LIMIT_EXCEEDED')
		expect(strictParser.state).toBe('stopped')
		expect(strictParser.parse('3\n')).toEqual([])
		expect(strictParser.flush()).toEqual([])
		expect(strictParser.state).toBe('stopped')
	})

	it('enforces exact field.limit and record.limit boundaries, skips field.limit on comments, and recovers quote-aware', () => {
		const boundary = new CSVParser({ field: { limit: 3 }, record: { limit: 7 } })
		expect(boundary.parse('a,b\n123,456\n')).toEqual([{ a: '123', b: '456' }])
		const errExact = captureError(() => boundary.parse('1234,1\n'))
		expect(
			isCSVError(errExact)
				? {
						code: errExact.code,
						line: errExact.line,
						column: errExact.column,
						offset: errExact.offset,
					}
				: undefined,
		).toEqual({
			code: 'LIMIT_EXCEEDED',
			line: 3,
			column: 4,
			offset: 15,
		})

		const commentedFieldLimit = new CSVParser({ comment: '#', field: { limit: 5 } })
		expect(commentedFieldLimit.parse('a\n# very long comment line\n123\n')).toEqual([{ a: '123' }])

		const fieldLimited = new CSVParser({ field: { limit: 5 } })
		expect(fieldLimited.parse('a,b\r\nok,123\r\n')).toEqual([{ a: 'ok', b: '123' }])
		const fieldErr = captureError(() => fieldLimited.parse('toolong_partial'))
		expect(isCSVError(fieldErr) && fieldErr.code).toBe('LIMIT_EXCEEDED')
		expect(fieldErr).toMatchObject({ context: { limit: 5 } })
		expect(fieldLimited.parse('discarded_tail\r\ngood,val\r\n')).toEqual([{ a: 'good', b: 'val' }])

		const quotedDiscard = new CSVParser({ field: { limit: 3 } })
		expect(quotedDiscard.parse('a\n')).toEqual([])
		const crlfErr = captureError(() => quotedDiscard.parse('"xy\r'))
		expect(isCSVError(crlfErr) && crlfErr.code).toBe('LIMIT_EXCEEDED')
		expect(quotedDiscard.parse('\nz"\nq\n')).toEqual([{ a: 'q' }])
		const badAfterQuoteDiscard = new CSVParser({ field: { limit: 3 }, strict: false })
		badAfterQuoteDiscard.parse('a\n')
		const badAfterQuoteErr = captureError(() => badAfterQuoteDiscard.parse('"xy\r'))
		expect(isCSVError(badAfterQuoteErr) && badAfterQuoteErr.code).toBe('LIMIT_EXCEEDED')
		expect(badAfterQuoteDiscard.parse('\nz"\nx"y\n')).toEqual([{ a: 'x"y' }])
		expect(badAfterQuoteDiscard.errors[0]?.line).toBe(4)

		const recordLimited = new CSVParser({ record: { limit: 10 } })
		const recErr = captureError(() => recordLimited.parse('a,b\r\n123456,7890'))
		expect(
			isCSVError(recErr)
				? {
						code: recErr.code,
						line: recErr.line,
						column: recErr.column,
						offset: recErr.offset,
					}
				: undefined,
		).toEqual({
			code: 'LIMIT_EXCEEDED',
			line: 2,
			column: 11,
			offset: 15,
		})
		expect(recErr).toMatchObject({ context: { limit: 10 } })
		expect(recordLimited.flush()).toEqual([])
		expect(recordLimited.parse('1,2\r\n')).toEqual([{ a: '1', b: '2' }])
	})

	it('recovers deterministically when strict or limit drops a mid-record tail at chunk end', () => {
		const strictMid = new CSVParser({ strict: true })
		strictMid.parse('a,b\n')
		const thrown = captureError(() => strictMid.parse('x\n1'))
		expect(isCSVError(thrown) && thrown.code).toBe('RAGGED_ROW')
		expect(strictMid.parse('2,34\n5,6\n')).toEqual([{ a: '5', b: '6' }])

		const limitMid = new CSVParser({ field: { limit: 3 }, strict: false })
		limitMid.parse('a,b\n')
		const limitThrown = captureError(() => limitMid.parse('long\nab'))
		expect(isCSVError(limitThrown) && limitThrown.code).toBe('LIMIT_EXCEEDED')
		expect(limitMid.parse('c\n1,2\n')).toEqual([{ a: '1', b: '2' }])

		const midQuote = new CSVParser({ field: { limit: 6 }, strict: false })
		midQuote.parse('a,b\n')
		const midQuoteErr = captureError(() => midQuote.parse('1,toolong'))
		expect(isCSVError(midQuoteErr) && midQuoteErr.code).toBe('LIMIT_EXCEEDED')
		expect(midQuote.parse('foo"bar\n2,3\n')).toEqual([{ a: '2', b: '3' }])

		const afterDelimQuote = new CSVParser({ field: { limit: 6 }, strict: false })
		afterDelimQuote.parse('a,b\n')
		const afterDelimErr = captureError(() => afterDelimQuote.parse('1,toolong'))
		expect(isCSVError(afterDelimErr) && afterDelimErr.code).toBe('LIMIT_EXCEEDED')
		expect(afterDelimQuote.parse(',"skip\nstill_skip"\n4,5\n')).toEqual([{ a: '4', b: '5' }])

		const discardClose = new CSVParser({ field: { limit: 2 } })
		discardClose.parse('a\n')
		const closeErr = captureError(() => discardClose.parse('"xy"'))
		expect(isCSVError(closeErr) && closeErr.code).toBe('LIMIT_EXCEEDED')
		expect(discardClose.state).toBe('discardingQuoteClose')
		expect(discardClose.parse('"\nnext"\n1\n')).toEqual([{ a: '1' }])
		expect(discardClose.state).toBe('idle')

		const discardDoubled = new CSVParser({ field: { limit: 2 } })
		discardDoubled.parse('a\n')
		const doubledErr = captureError(() => discardDoubled.parse('"xy"'))
		expect(isCSVError(doubledErr) && doubledErr.code).toBe('LIMIT_EXCEEDED')
		expect(discardDoubled.parse('"rest\n1\n2"\nok\n')).toEqual([{ a: 'ok' }])

		const discardBackslash = new CSVParser({ field: { limit: 2 }, escape: 'backslash' })
		discardBackslash.parse('a\n')
		const backslashErr = captureError(() => discardBackslash.parse('"xy\\'))
		expect(isCSVError(backslashErr) && backslashErr.code).toBe('LIMIT_EXCEEDED')
		expect(discardBackslash.state).toBe('discardingQuotedEscape')
		expect(discardBackslash.parse('"\nstill"\n9\n')).toEqual([{ a: '9' }])

		const commentLimitSingle = new CSVParser({ comment: '#', header: false, record: { limit: 4 } })
		const singleCommentErr = captureError(() => commentLimitSingle.parse('#aaaa,"x\n'))
		expect(isCSVError(singleCommentErr) && singleCommentErr.code).toBe('LIMIT_EXCEEDED')
		expect(commentLimitSingle.state).toBe('idle')
		expect(commentLimitSingle.parse('b\n')).toEqual([{ column1: 'b' }])

		const commentLimitSplit = new CSVParser({ comment: '#', header: false, record: { limit: 4 } })
		const splitCommentErr = captureError(() => commentLimitSplit.parse('#aaaa,"x'))
		expect(isCSVError(splitCommentErr) && splitCommentErr.code).toBe('LIMIT_EXCEEDED')
		expect(commentLimitSplit.state).toBe('discardingComment')
		expect(commentLimitSplit.parse('still"\nb\n')).toEqual([{ column1: 'b' }])

		const strictCommentFollow = new CSVParser({ comment: '#', strict: true })
		const strictRaggedErr = captureError(() => strictCommentFollow.parse('a,b\n1\n# see,"x\n'))
		expect(isCSVError(strictRaggedErr) && strictRaggedErr.code).toBe('RAGGED_ROW')
		expect(strictCommentFollow.state).toBe('idle')
		expect(strictCommentFollow.parse('2,3\n')).toEqual([{ a: '2', b: '3' }])

		const splitDiscardComment = new CSVParser({ comment: '##', strict: true })
		const splitDiscardErr = captureError(() => splitDiscardComment.parse('a,b\n1\n#'))
		expect(isCSVError(splitDiscardErr) && splitDiscardErr.code).toBe('RAGGED_ROW')
		expect(splitDiscardComment.state).toBe('discardingCommentHead')
		expect(splitDiscardComment.parse('# note,"x\n2,3\n')).toEqual([{ a: '2', b: '3' }])

		const missedDiscardQuoteComment = new CSVParser({ comment: '"#', strict: true })
		const missDiscardErr = captureError(() => missedDiscardQuoteComment.parse('a,b\n1\n"'))
		expect(isCSVError(missDiscardErr) && missDiscardErr.code).toBe('RAGGED_ROW')
		expect(missedDiscardQuoteComment.state).toBe('discardingCommentHead')
		expect(missedDiscardQuoteComment.parse('x\ny"\n2,3\n')).toEqual([{ a: '2', b: '3' }])

		const commentHeadOverflow = new CSVParser({
			comment: '####',
			header: false,
			record: { limit: 2 },
		})
		const headOverflowErr = captureError(() => commentHeadOverflow.parse('###'))
		expect(isCSVError(headOverflowErr) && headOverflowErr.code).toBe('LIMIT_EXCEEDED')
		expect(commentHeadOverflow.state).toBe('discardingCommentHead')
		expect(commentHeadOverflow.parse('#,"x\n1\n')).toEqual([{ column1: '1' }])
	})

	it('emits unquoted and quoted flush tails and resets completely on clear', () => {
		const parser = new CSVParser({ strict: false })
		expect(parser.parse('a,b\r\n1,"unclosed')).toEqual([])
		expect(parser.flush()).toEqual([{ a: '1', b: 'unclosed' }])
		expect(parser.errors.map((error) => error.code)).toEqual(['UNTERMINATED_QUOTE'])

		parser.clear()
		expect(parser.columns).toEqual([])
		expect(parser.errors).toEqual([])
		expect(parser.parse('x,y\n10,20\n')).toEqual([{ x: '10', y: '20' }])
		expect(parser.columns).toEqual(['x', 'y'])
		expect(parser.errors).toEqual([])
	})

	it('tracks exact line numbers across multi-line dropped remainders and chunk-split comments', () => {
		const fieldParser = new CSVParser({ field: { limit: 4 }, strict: true })
		const limitErr = captureError(() => fieldParser.parse('a,b\r\n1,toolong\r\ndrop3\ndrop4\r\n'))
		expect(isCSVError(limitErr) && limitErr.code).toBe('LIMIT_EXCEEDED')
		const raggedAfterLimit = captureError(() => fieldParser.parse('1,2,3\r\n'))
		expect(isCSVError(raggedAfterLimit) && raggedAfterLimit.code).toBe('RAGGED_ROW')
		expect(isCSVError(raggedAfterLimit) ? raggedAfterLimit.line : undefined).toBe(5)

		const strictParser = new CSVParser({ strict: true })
		const midErr = captureError(() => strictParser.parse('a,b\r\n1\r\ndrop3\ndrop4\r\n'))
		expect(isCSVError(midErr) && midErr.code).toBe('RAGGED_ROW')
		expect(isCSVError(midErr) ? midErr.line : undefined).toBe(2)
		const afterMidErr = captureError(() => strictParser.parse('only_one\r\n'))
		expect(isCSVError(afterMidErr) && afterMidErr.code).toBe('RAGGED_ROW')
		expect(isCSVError(afterMidErr) ? afterMidErr.line : undefined).toBe(5)

		const commented = new CSVParser({ comment: '###' })
		const rows = [
			...'### skip "quote"\r\na,b\r\n### next "bad\r\n1,2\r\n'
				.split('')
				.flatMap((unit) => commented.parse(unit)),
			...commented.flush(),
		]
		expect(rows).toEqual([{ a: '1', b: '2' }])
		expect(commented.errors).toEqual([])

		const splitCommentFlush = new CSVParser({ comment: '##' })
		expect(splitCommentFlush.parse('a\n1\n#')).toEqual([{ a: '1' }])
		expect(splitCommentFlush.parse('#note')).toEqual([])
		expect(splitCommentFlush.state).toBe('comment')
		expect(splitCommentFlush.flush()).toEqual([])
		expect(splitCommentFlush.state).toBe('idle')

		const quotedHashComment = new CSVParser({ comment: '##', quote: '#' })
		expect(quotedHashComment.parse('a\n#x\ny#\n')).toEqual([{ a: 'x\ny' }])
		expect(quotedHashComment.errors).toEqual([])

		const quotedDefaultComment = new CSVParser({ comment: '"#', header: false })
		expect(quotedDefaultComment.parse('"a\nb"\n')).toEqual([{ column1: 'a\nb' }])
		expect(quotedDefaultComment.errors).toEqual([])

		const doubledQuoteComment = new CSVParser({ comment: '"""#', header: false })
		expect(doubledQuoteComment.parse('"""a\nb"\n')).toEqual([{ column1: '"a\nb' }])
		expect(doubledQuoteComment.errors).toEqual([])

		const mismatchCommaLimit = new CSVParser({ comment: 'abc', field: { limit: 1 } })
		const commaLimitErr = captureError(() => mismatchCommaLimit.parse('a\nab,1\n'))
		expect(isCSVError(commaLimitErr) && commaLimitErr.code).toBe('LIMIT_EXCEEDED')
		const mismatchBreakLimit = new CSVParser({ comment: 'abc', field: { limit: 1 } })
		const breakLimitErr = captureError(() => mismatchBreakLimit.parse('a\nab\n'))
		expect(isCSVError(breakLimitErr) && breakLimitErr.code).toBe('LIMIT_EXCEEDED')
		const mismatchFlushLimit = new CSVParser({ comment: 'abc', field: { limit: 1 } })
		mismatchFlushLimit.parse('a\nab')
		const flushLimitErr = captureError(() => mismatchFlushLimit.flush())
		expect(isCSVError(flushLimitErr) && flushLimitErr.code).toBe('LIMIT_EXCEEDED')
	})
})
