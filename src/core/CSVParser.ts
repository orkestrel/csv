import type {
	CSVParserInterface,
	CSVParserOptions,
	CSVParserState,
	CSVRow,
	Position,
	RawRecord,
	ResolvedParseOptions,
} from './types.js'
import { BOM } from '@orkestrel/codec'
import {
	andOf,
	attempt,
	boundsOf,
	defaultOption,
	isBoolean,
	isSafeInteger,
	isString,
	literalOf,
	optionalGroupOption,
	optionalOption,
	pickDefined,
	resolveOptions,
} from '@orkestrel/contract'
import { DEFAULT_PARSE_OPTIONS, MAX_ERRORS } from './constants.js'
import { CSVError } from './errors.js'
import {
	buildRow,
	deriveHeader,
	matchesBlankCSVRecord,
	matchesCSVBreakCode,
	matchesCSVSpaces,
	refuseCSVOption,
	resolveParseOptions,
	scanRecord,
	trimCSVSpaces,
} from './helpers.js'
import { isCSVEscapeStyle } from './validators.js'

/**
 * Decodes chunked CSV text incrementally, implementing {@link CSVParserInterface}
 * with an explicit {@link CSVParserState} machine, bounded trailing-record buffering,
 * and linear unquoted scanning.
 *
 * @remarks
 * - **Streaming framing.** `parse(chunk)` buffers only an incomplete trailing record across
 *   chunks and decodes complete records immediately into null-prototype {@link CSVRow}s.
 * - **Header resolution.** With `header: true`, the first non-omitted record resolves
 *   `columns` (exempt from `limit`). With `header: false`, the first non-omitted record fixes
 *   positional `column1..columnN` immediately upon arrival so rows stream without buffering the
 *   whole input; subsequent rows use `ragged` against those columns.
 * - **Throws & recovery.** Non-string `chunk` throws `INVALID_OPTION` without changing state.
 *   `field.limit` (on data records; comment lines skip `field.limit`) and `record.limit` (on all
 *   records including comment lines) throw `LIMIT_EXCEEDED` even when `strict` is `false`.
 *   `strict: true` throws on token, header, data-record `limit`, or ragged-row faults in
 *   stream order. Any non-stop throw during `parse` discards the remainder of that chunk while
 *   preserving data quote/escape/break framing or raw comment framing so later chunks resume at
 *   the following unquoted record break. After positive `options.limit` sets `'stopped'`, later
 *   `parse` and `flush` calls return `[]` without scanning or recording further errors in both
 *   `strict: false` and `strict: true` modes.
 *
 * @example
 * ```ts
 * import { CSVParser } from '@orkestrel/csv'
 *
 * const parser = new CSVParser()
 * parser.parse('a,b\n1,') // []
 * parser.parse('2\n3,') // [{ a: '1', b: '2' }]
 * parser.flush() // [{ a: '3', b: '' }]
 * ```
 */
export class CSVParser implements CSVParserInterface {
	readonly #options: ResolvedParseOptions
	readonly #delimiterCode: number
	readonly #quoteCode: number
	readonly #backslashEscape: boolean
	readonly #fieldLimit: number | undefined
	readonly #recordLimit: number | undefined
	#state: CSVParserState = 'idle'
	#columns: readonly string[] = []
	#errors: CSVError[] = []
	#fragments: string[] = []
	#bomChecked = false
	#rowCount = 0
	#offset = 0
	#line = 1
	#column = 1
	#recordStartOffset = 0
	#recordStartLine = 1
	#recordStartColumn = 1
	#recordLength = 0
	#fieldLength = 0
	#commentPrefixIndex = 0
	#pendingCarriageReturn = false
	#pendingQuotedCarriageReturn = false

	/**
	 * Creates a streaming CSV parser with validated dialect, header, ragged-row,
	 * record-count, and field/record buffer limits.
	 *
	 * @param options - Streaming parser configuration
	 * @throws {CSVError} Thrown when any option fails validation.
	 */
	constructor(options?: CSVParserOptions) {
		const resolved = resolveOptions(
			options,
			{
				delimiter: defaultOption(isString, DEFAULT_PARSE_OPTIONS.delimiter),
				quote: defaultOption(isString, DEFAULT_PARSE_OPTIONS.quote),
				escape: defaultOption(isCSVEscapeStyle, DEFAULT_PARSE_OPTIONS.escape),
				header: defaultOption(isBoolean, DEFAULT_PARSE_OPTIONS.header),
				comment: optionalOption(isString),
				blanks: defaultOption(isBoolean, DEFAULT_PARSE_OPTIONS.blanks),
				trim: defaultOption(isBoolean, DEFAULT_PARSE_OPTIONS.trim),
				ragged: defaultOption(literalOf('collect', 'pad', 'error'), DEFAULT_PARSE_OPTIONS.ragged),
				limit: defaultOption(andOf(isSafeInteger, boundsOf(0)), DEFAULT_PARSE_OPTIONS.limit),
				strict: defaultOption(isBoolean, DEFAULT_PARSE_OPTIONS.strict),
				field: optionalGroupOption({ limit: optionalOption(andOf(isSafeInteger, boundsOf(1))) }),
				record: optionalGroupOption({ limit: optionalOption(andOf(isSafeInteger, boundsOf(1))) }),
			},
			{
				door: 'CSVParser',
				refuse: (fault) => refuseCSVOption(fault, 'CSVParser'),
			},
		)

		const validated = resolveParseOptions({
			delimiter: resolved.delimiter,
			quote: resolved.quote,
			...pickDefined({ comment: resolved.comment }),
		})

		this.#options = {
			delimiter: validated.delimiter,
			quote: validated.quote,
			escape: resolved.escape,
			header: resolved.header,
			...pickDefined({ comment: validated.comment }),
			blanks: resolved.blanks,
			trim: resolved.trim,
			ragged: resolved.ragged,
			infer: false,
			limit: resolved.limit,
			strict: resolved.strict,
		}
		this.#delimiterCode = this.#options.delimiter.charCodeAt(0)
		this.#quoteCode = this.#options.quote.charCodeAt(0)
		this.#backslashEscape = this.#options.escape === 'backslash'
		this.#fieldLimit = resolved.field?.limit
		this.#recordLimit = resolved.record?.limit
	}

	/** Exposes the active parser lexical/discard lifecycle state. */
	get state(): CSVParserState {
		return this.#state
	}

	/** Holds resolved header columns in source order (empty before the first non-omitted record). */
	get columns(): readonly string[] {
		return [...this.#columns]
	}

	/** Lists malformed-input errors collected in non-strict mode (capped at {@link MAX_ERRORS}). */
	get errors(): readonly CSVError[] {
		return [...this.#errors]
	}

	/**
	 * Decodes complete CSV records carried in `chunk` and buffers any incomplete trailing record.
	 *
	 * @throws {CSVError} Thrown when `chunk` is not a string (`'INVALID_OPTION'`), `field.limit` or
	 * `record.limit` overflows (`'LIMIT_EXCEEDED'`), or `strict` is `true` and a parse error occurs.
	 */
	parse(chunk: string): readonly CSVRow[] {
		if (!isString(chunk)) {
			throw new CSVError('CSV chunk must be a string', {
				code: 'INVALID_OPTION',
				location: this.#cursor(),
			})
		}
		if (this.#state === 'stopped' || chunk.length === 0) return []

		const text = this.#stripLeadingBOM(chunk)
		if (text.length === 0) return []

		const initialIndex = this.#consumeLeadingNewline(text)
		const rows: CSVRow[] = []
		const scanIndex = this.#isDiscardingState()
			? this.#scanDiscard(text, initialIndex, true, false)
			: initialIndex
		if (scanIndex >= text.length) return rows

		if (this.#canUseFastUnquoted()) {
			const resumedIndex = this.#scanFastUnquoted(text, scanIndex, rows)
			if (resumedIndex >= text.length) return rows
			this.#scanFramed(text, resumedIndex, rows)
			return rows
		}

		this.#scanFramed(text, scanIndex, rows)
		return rows
	}

	/**
	 * Finalizes any trailing unterminated record at stream end and resets buffer state.
	 *
	 * @throws {CSVError} Thrown when a trailing partial comment prefix replays past `field.limit`
	 * (`'LIMIT_EXCEEDED'`), or when `strict` is `true` and the trailing record has a parse error.
	 */
	flush(): readonly CSVRow[] {
		if (this.#state === 'stopped') return []
		if (this.#isDiscardingState()) {
			this.#resetRecordBuffer()
			this.#pendingCarriageReturn = false
			this.#pendingQuotedCarriageReturn = false
			return []
		}
		if (this.#pendingCarriageReturn) this.#pendingCarriageReturn = false
		if (this.#state === 'commentHead' && this.#commentPrefixIndex > 0) {
			const comment = this.#options.comment
			if (comment !== undefined) {
				this.#replayCommentPrefix(comment, '', 0, this.#cursor(), 'flush')
			}
		}
		if (this.#fragments.length === 0) {
			this.#resetRecordBuffer()
			return []
		}

		const recordText = this.#fragments.join('')
		const startPosition: Position = {
			offset: this.#recordStartOffset,
			line: this.#recordStartLine,
			column: this.#recordStartColumn,
		}
		this.#resetRecordBuffer()

		const rows: CSVRow[] = []
		this.#decodeRecordText(recordText, startPosition, rows)
		return rows
	}

	/** Clears buffered fragments, resolved columns, counters, and collected errors for a fresh stream. */
	clear(): void {
		this.#columns = []
		this.#errors = []
		this.#bomChecked = false
		this.#rowCount = 0
		this.#offset = 0
		this.#line = 1
		this.#column = 1
		this.#pendingCarriageReturn = false
		this.#pendingQuotedCarriageReturn = false
		this.#resetRecordBuffer()
	}

	#cursor(): Position {
		return { offset: this.#offset, line: this.#line, column: this.#column }
	}

	#isDiscardingState(): boolean {
		return (
			this.#state === 'discardingCommentHead' ||
			this.#state === 'discardingComment' ||
			this.#state === 'discardingFieldStart' ||
			this.#state === 'discarding' ||
			this.#state === 'discardingQuoted' ||
			this.#state === 'discardingQuotedEscape' ||
			this.#state === 'discardingQuoteClose'
		)
	}

	#resetRecordBuffer(): void {
		this.#fragments = []
		this.#state = 'idle'
		this.#recordStartOffset = this.#offset
		this.#recordStartLine = this.#line
		this.#recordStartColumn = this.#column
		this.#recordLength = 0
		this.#fieldLength = 0
		this.#commentPrefixIndex = 0
		this.#pendingQuotedCarriageReturn = false
	}

	#stripLeadingBOM(chunk: string): string {
		if (this.#bomChecked) return chunk
		this.#bomChecked = true
		return chunk.startsWith(BOM) ? chunk.slice(BOM.length) : chunk
	}

	#consumeLeadingNewline(chunk: string): number {
		if (!this.#pendingCarriageReturn) return 0
		this.#pendingCarriageReturn = false
		if (chunk.charCodeAt(0) === 10) {
			this.#offset += 1
			this.#recordStartOffset = this.#offset
			return 1
		}
		return 0
	}

	#canUseFastUnquoted(): boolean {
		return (
			this.#state === 'idle' &&
			this.#columns.length > 0 &&
			this.#fragments.length === 0 &&
			this.#options.comment === undefined &&
			this.#fieldLimit === undefined &&
			this.#recordLimit === undefined
		)
	}

	#replayDiscardCommentPrefix(comment: string): void {
		const matchedLength = this.#commentPrefixIndex
		this.#state = 'discardingFieldStart'
		this.#commentPrefixIndex = 0
		for (let index = 0; index < matchedLength; index += 1) {
			const prefixCode = comment.charCodeAt(index)
			if (this.#state === 'discardingQuoteClose') {
				if (prefixCode === this.#quoteCode) {
					this.#state = 'discardingQuoted'
				} else {
					this.#state = prefixCode === this.#delimiterCode ? 'discardingFieldStart' : 'discarding'
				}
			} else if (this.#state === 'discardingQuotedEscape') {
				this.#state = 'discardingQuoted'
			} else if (this.#state === 'discardingQuoted') {
				if (this.#backslashEscape && prefixCode === 92) {
					this.#state = 'discardingQuotedEscape'
				} else if (prefixCode === this.#quoteCode) {
					this.#state = this.#backslashEscape ? 'discarding' : 'discardingQuoteClose'
				}
			} else if (prefixCode === this.#delimiterCode) {
				this.#state = 'discardingFieldStart'
			} else if (this.#state === 'discardingFieldStart' && prefixCode === this.#quoteCode) {
				this.#state = 'discardingQuoted'
			} else {
				this.#state = 'discarding'
			}
		}
	}

	#scanDiscard(chunk: string, from: number, stopAtBreak: boolean, startedAtBreak: boolean): number {
		const length = chunk.length
		const comment = this.#options.comment
		let resumeAt = length
		let foundBreak = startedAtBreak && from >= length
		let done = false
		let skipUntil = from
		for (let index = from; index < length && !done; index += 1) {
			if (index < skipUntil) continue
			const code = chunk.charCodeAt(index)
			if (this.#state === 'discardingCommentHead' && comment !== undefined) {
				if (!matchesCSVBreakCode(code) && code === comment.charCodeAt(this.#commentPrefixIndex)) {
					this.#offset += 1
					this.#column += 1
					this.#pendingCarriageReturn = false
					foundBreak = false
					this.#commentPrefixIndex += 1
					if (this.#commentPrefixIndex === comment.length) {
						this.#state = 'discardingComment'
						this.#commentPrefixIndex = 0
					}
					continue
				}
				if (this.#commentPrefixIndex > 0) {
					this.#replayDiscardCommentPrefix(comment)
				} else {
					this.#state = 'discardingFieldStart'
				}
			}
			if (this.#state === 'discardingQuoteClose') {
				if (code === this.#quoteCode) {
					this.#state = 'discardingQuoted'
					this.#offset += 1
					this.#column += 1
					foundBreak = false
					this.#pendingCarriageReturn = false
					continue
				}
				this.#state = 'discarding'
			}

			if (this.#state === 'discardingQuoted' || this.#state === 'discardingQuotedEscape') {
				foundBreak = false
				this.#pendingCarriageReturn = false
				if (this.#pendingQuotedCarriageReturn) {
					this.#pendingQuotedCarriageReturn = false
					if (code === 10) {
						this.#offset += 1
						continue
					}
				}
				this.#offset += 1
				if (code === 13) {
					this.#line += 1
					this.#column = 1
					if (index + 1 < length) {
						if (chunk.charCodeAt(index + 1) === 10) {
							this.#offset += 1
							skipUntil = index + 2
						}
					} else {
						this.#pendingQuotedCarriageReturn = true
					}
				} else if (code === 10) {
					this.#line += 1
					this.#column = 1
				} else {
					this.#column += 1
				}

				if (this.#state === 'discardingQuotedEscape') {
					this.#state = 'discardingQuoted'
				} else if (this.#backslashEscape && code === 92) {
					this.#state = 'discardingQuotedEscape'
				} else if (code === this.#quoteCode) {
					if (!this.#backslashEscape) {
						if (index + 1 < length) {
							if (chunk.charCodeAt(index + 1) === this.#quoteCode) {
								this.#offset += 1
								this.#column += 1
								skipUntil = index + 2
							} else {
								this.#state = 'discarding'
							}
						} else {
							this.#state = 'discardingQuoteClose'
						}
					} else {
						this.#state = 'discarding'
					}
				}
				continue
			}

			this.#offset += 1
			if (code === 13) {
				this.#line += 1
				this.#column = 1
				const hasLF = index + 1 < length && chunk.charCodeAt(index + 1) === 10
				if (hasLF) {
					this.#offset += 1
					skipUntil = index + 2
					this.#pendingCarriageReturn = false
				} else {
					this.#pendingCarriageReturn = index + 1 === length
				}
				foundBreak = true
				if (stopAtBreak) {
					resumeAt = hasLF ? index + 2 : index + 1
					done = true
				} else {
					this.#commentPrefixIndex = 0
					this.#state = comment !== undefined ? 'discardingCommentHead' : 'discardingFieldStart'
				}
				continue
			}

			if (code === 10) {
				this.#line += 1
				this.#column = 1
				this.#pendingCarriageReturn = false
				foundBreak = true
				if (stopAtBreak) {
					resumeAt = index + 1
					done = true
				} else {
					this.#commentPrefixIndex = 0
					this.#state = comment !== undefined ? 'discardingCommentHead' : 'discardingFieldStart'
				}
				continue
			}

			this.#column += 1
			this.#pendingCarriageReturn = false
			foundBreak = false
			if (this.#state !== 'discardingComment') {
				if (code === this.#delimiterCode) {
					this.#state = 'discardingFieldStart'
				} else if (this.#state === 'discardingFieldStart' && code === this.#quoteCode) {
					this.#state = 'discardingQuoted'
				} else {
					this.#state = 'discarding'
				}
			}
		}

		if (foundBreak) this.#resetRecordBuffer()
		return resumeAt
	}

	#scanFastUnquoted(chunk: string, from: number, rows: CSVRow[]): number {
		const length = chunk.length
		const columns = this.#columns
		const width = columns.length
		const delimiterCode = this.#delimiterCode
		const quoteCode = this.#quoteCode
		const trim = this.#options.trim
		const limit = this.#options.limit
		let lineStart = from
		let fieldStart = from
		let columnIndex = 0
		let row: CSVRow = Object.create(null)
		let skipUntil = from
		let abortAt = -1
		for (let index = from; index < length && abortAt < 0; index += 1) {
			if (index < skipUntil) continue
			const code = chunk.charCodeAt(index)
			if (code === quoteCode) {
				abortAt = lineStart
				continue
			}
			if (code === delimiterCode) {
				if (columnIndex >= width) {
					abortAt = lineStart
					continue
				}
				const columnName = columns[columnIndex]
				if (columnName !== undefined) {
					const raw = chunk.slice(fieldStart, index)
					row[columnName] = trim ? trimCSVSpaces(raw) : raw
				}
				columnIndex += 1
				fieldStart = index + 1
				continue
			}
			if (matchesCSVBreakCode(code)) {
				const isBlankSingleLine =
					columnIndex === 0 &&
					(index === fieldStart || (trim && matchesCSVSpaces(chunk, fieldStart, index))) &&
					!this.#options.blanks
				if (isBlankSingleLine) {
					const eolStep =
						code === 13 && index + 1 < length && chunk.charCodeAt(index + 1) === 10 ? 2 : 1
					this.#line += 1
					this.#column = 1
					this.#offset += index - lineStart + eolStep
					if (code === 13 && index + 1 === length) this.#pendingCarriageReturn = true
					skipUntil = index + eolStep
					lineStart = skipUntil
					fieldStart = skipUntil
					continue
				}
				if (columnIndex + 1 !== width || (limit > 0 && this.#rowCount >= limit)) {
					abortAt = lineStart
					continue
				}
				const columnName = columns[columnIndex]
				if (columnName !== undefined) {
					const raw = chunk.slice(fieldStart, index)
					row[columnName] = trim ? trimCSVSpaces(raw) : raw
				}
				rows.push(row)
				this.#rowCount += 1
				const eolStep =
					code === 13 && index + 1 < length && chunk.charCodeAt(index + 1) === 10 ? 2 : 1
				this.#line += 1
				this.#column = 1
				this.#offset += index - lineStart + eolStep
				if (code === 13 && index + 1 === length) this.#pendingCarriageReturn = true
				row = Object.create(null)
				columnIndex = 0
				skipUntil = index + eolStep
				lineStart = skipUntil
				fieldStart = skipUntil
			}
		}
		if (abortAt >= 0) {
			this.#recordStartOffset = this.#offset
			this.#recordStartLine = this.#line
			this.#recordStartColumn = this.#column
			return abortAt
		}
		if (lineStart < length) {
			const tail = chunk.slice(lineStart)
			this.#fragments.push(tail)
			this.#recordStartOffset = this.#offset
			this.#recordStartLine = this.#line
			this.#recordStartColumn = this.#column
			this.#offset += tail.length
			this.#column += tail.length
			this.#recordLength = tail.length
			this.#state = 'fieldStart'
			for (let index = 0; index < tail.length; index += 1) {
				this.#applyUnquotedChar(tail.charCodeAt(index))
			}
		}
		return length
	}

	#scanFramed(chunk: string, from: number, rows: CSVRow[]): void {
		const length = chunk.length
		const comment = this.#options.comment
		let recordStartIndex = from
		let skipUntil = from
		let stopped = false
		for (let index = from; index < length && !stopped; index += 1) {
			if (index < skipUntil) continue
			const code = chunk.charCodeAt(index)
			const previousOffset = this.#offset
			const previousLine = this.#line
			const previousColumn = this.#column
			const position: Position = {
				offset: previousOffset,
				line: previousLine,
				column: previousColumn,
			}

			if (this.#state === 'idle') {
				this.#state = comment !== undefined ? 'commentHead' : 'fieldStart'
			}

			if (this.#state === 'commentHead' && comment !== undefined) {
				if (!matchesCSVBreakCode(code) && code === comment.charCodeAt(this.#commentPrefixIndex)) {
					this.#offset += 1
					this.#column += 1
					this.#recordLength += 1
					this.#commentPrefixIndex += 1
					if (this.#commentPrefixIndex === comment.length) {
						this.#state = 'comment'
						this.#fragments = []
					}
					this.#checkRecordLimit(chunk, index + 1, position)
					continue
				}
				if (this.#commentPrefixIndex > 0) {
					this.#replayCommentPrefix(comment, chunk, index, position, 'scan')
				} else {
					this.#state = 'fieldStart'
				}
			}

			if (this.#state === 'quoteClose') {
				if (code === this.#quoteCode) {
					this.#state = 'quoted'
					this.#offset += 1
					this.#column += 1
					this.#recordLength += 1
					this.#fieldLength += 1
					this.#checkBufferLimits(chunk, index + 1, position)
					continue
				}
				this.#state = 'unquoted'
			}

			if (this.#state === 'quoted' || this.#state === 'quotedEscape') {
				if (this.#pendingQuotedCarriageReturn) {
					this.#pendingQuotedCarriageReturn = false
					if (code === 10) {
						this.#offset += 1
						this.#recordLength += 1
						this.#fieldLength += 1
						this.#checkBufferLimits(chunk, index + 1, position)
						continue
					}
				}
				this.#offset += 1
				this.#recordLength += 1
				this.#fieldLength += 1
				if (code === 13) {
					this.#line += 1
					this.#column = 1
					if (index + 1 < length) {
						if (chunk.charCodeAt(index + 1) === 10) {
							this.#offset += 1
							this.#recordLength += 1
							this.#fieldLength += 1
							skipUntil = index + 2
						}
					} else {
						this.#pendingQuotedCarriageReturn = true
					}
				} else if (code === 10) {
					this.#line += 1
					this.#column = 1
				} else {
					this.#column += 1
				}

				if (this.#state === 'quotedEscape') {
					this.#state = 'quoted'
				} else if (this.#backslashEscape && code === 92) {
					this.#state = 'quotedEscape'
				} else if (code === this.#quoteCode) {
					if (!this.#backslashEscape) {
						if (index + 1 < length) {
							if (chunk.charCodeAt(index + 1) === this.#quoteCode) {
								this.#offset += 1
								this.#column += 1
								this.#recordLength += 1
								this.#fieldLength += 1
								skipUntil = index + 2
							} else {
								this.#state = 'unquoted'
							}
						} else {
							this.#state = 'quoteClose'
						}
					} else {
						this.#state = 'unquoted'
					}
				}

				this.#checkBufferLimits(chunk, skipUntil > index + 1 ? skipUntil : index + 1, position)
				continue
			}

			if (this.#state === 'comment') {
				if (matchesCSVBreakCode(code)) {
					const eolStep =
						code === 13 && index + 1 < length && chunk.charCodeAt(index + 1) === 10 ? 2 : 1
					this.#advanceBreakCursor(chunk, index, eolStep)
					this.#resetRecordBuffer()
					skipUntil = index + eolStep
					recordStartIndex = skipUntil
					continue
				}
				this.#offset += 1
				this.#column += 1
				this.#recordLength += 1
				this.#checkRecordLimit(chunk, index + 1, position)
				continue
			}

			if (matchesCSVBreakCode(code)) {
				const rawSegment = chunk.slice(recordStartIndex, index)
				const eolStep =
					code === 13 && index + 1 < length && chunk.charCodeAt(index + 1) === 10 ? 2 : 1
				stopped = this.#commitRecordLine(chunk, rawSegment, index, eolStep, rows)
				skipUntil = index + eolStep
				recordStartIndex = skipUntil
				continue
			}

			this.#offset += 1
			this.#column += 1
			this.#recordLength += 1
			this.#applyUnquotedChar(code)
			this.#checkBufferLimits(chunk, index + 1, position)
		}

		if (!stopped && recordStartIndex < length && this.#state !== 'comment') {
			const tail = chunk.slice(recordStartIndex)
			this.#fragments.push(tail)
		}
	}

	#advanceBreakCursor(chunk: string, index: number, eolStep: number): void {
		const length = chunk.length
		const code = chunk.charCodeAt(index)
		this.#offset += eolStep
		this.#line += 1
		this.#column = 1
		if (code === 13 && index + 1 === length) this.#pendingCarriageReturn = true
	}

	#commitRecordLine(
		chunk: string,
		rawSegment: string,
		index: number,
		eolStep: number,
		rows: CSVRow[],
	): boolean {
		const recordText =
			this.#fragments.length === 0 ? rawSegment : `${this.#fragments.join('')}${rawSegment}`
		const startPosition: Position = {
			offset: this.#recordStartOffset,
			line: this.#recordStartLine,
			column: this.#recordStartColumn,
		}
		this.#advanceBreakCursor(chunk, index, eolStep)
		this.#resetRecordBuffer()
		const skipUntil = index + eolStep
		const outcome = attempt(() => this.#decodeRecordText(recordText, startPosition, rows))
		if (!outcome.success) {
			if (this.#state !== 'stopped') {
				this.#state =
					this.#options.comment !== undefined ? 'discardingCommentHead' : 'discardingFieldStart'
				this.#commentPrefixIndex = 0
				this.#scanDiscard(chunk, skipUntil, false, true)
			}
			throw outcome.error
		}
		return !outcome.value
	}

	#applyUnquotedChar(code: number): void {
		if (this.#state === 'fieldStart' && code === this.#quoteCode) {
			this.#state = 'quoted'
			this.#fieldLength += 1
			return
		}
		if (code === this.#delimiterCode) {
			this.#state = 'fieldStart'
			this.#fieldLength = 0
			return
		}
		this.#state = 'unquoted'
		this.#fieldLength += 1
	}

	#replayCommentPrefix(
		comment: string,
		chunk: string,
		resumeAtIndex: number,
		location: Position,
		mode: 'scan' | 'flush',
	): void {
		const matchedLength = this.#commentPrefixIndex
		this.#state = 'fieldStart'
		this.#fieldLength = 0
		this.#commentPrefixIndex = 0
		let fieldLimitExceeded = false
		for (let index = 0; index < matchedLength; index += 1) {
			const prefixCode = comment.charCodeAt(index)
			if (this.#state === 'quoteClose') {
				if (prefixCode === this.#quoteCode) {
					this.#state = 'quoted'
					this.#fieldLength += 1
				} else {
					this.#state = 'unquoted'
					this.#applyUnquotedChar(prefixCode)
				}
			} else if (this.#state === 'quotedEscape') {
				this.#state = 'quoted'
				this.#fieldLength += 1
			} else if (this.#state === 'quoted') {
				this.#fieldLength += 1
				if (this.#backslashEscape && prefixCode === 92) {
					this.#state = 'quotedEscape'
				} else if (prefixCode === this.#quoteCode) {
					this.#state = this.#backslashEscape ? 'unquoted' : 'quoteClose'
				}
			} else {
				this.#applyUnquotedChar(prefixCode)
			}
			if (this.#fieldLimit !== undefined && this.#fieldLength > this.#fieldLimit) {
				fieldLimitExceeded = true
			}
		}
		if (fieldLimitExceeded && this.#fieldLimit !== undefined) {
			if (mode === 'scan') {
				this.#dropLimitOverflow(
					chunk,
					resumeAtIndex,
					location,
					'field exceeds configured limit',
					this.#fieldLimit,
				)
			}
			if (mode === 'flush') {
				this.#resetRecordBuffer()
				throw new CSVError('field exceeds configured limit', {
					code: 'LIMIT_EXCEEDED',
					location,
					context: { limit: this.#fieldLimit },
				})
			}
		}
	}

	#dropLimitOverflow(
		chunk: string,
		resumeAfterIndex: number,
		location: Position,
		message: string,
		limit: number,
	): never {
		const quotedCarriageReturn = this.#pendingQuotedCarriageReturn
		const commentPrefixIndex = this.#commentPrefixIndex
		const discardState = this.#stateToDiscardState()
		this.#resetRecordBuffer()
		this.#pendingQuotedCarriageReturn = quotedCarriageReturn
		this.#state = discardState
		if (discardState === 'discardingCommentHead') this.#commentPrefixIndex = commentPrefixIndex
		this.#scanDiscard(chunk, resumeAfterIndex, false, false)
		throw new CSVError(message, {
			code: 'LIMIT_EXCEEDED',
			location,
			context: { limit },
		})
	}

	#stateToDiscardState(): CSVParserState {
		switch (this.#state) {
			case 'commentHead':
			case 'discardingCommentHead':
				return 'discardingCommentHead'
			case 'comment':
			case 'discardingComment':
				return 'discardingComment'
			case 'quoted':
			case 'discardingQuoted':
				return 'discardingQuoted'
			case 'quotedEscape':
			case 'discardingQuotedEscape':
				return 'discardingQuotedEscape'
			case 'quoteClose':
			case 'discardingQuoteClose':
				return 'discardingQuoteClose'
			case 'fieldStart':
			case 'idle':
			case 'discardingFieldStart':
				return 'discardingFieldStart'
			case 'unquoted':
			case 'discarding':
			case 'stopped':
				return 'discarding'
		}
	}

	#checkRecordLimit(chunk: string, resumeAfterIndex: number, location: Position): void {
		if (this.#recordLimit !== undefined && this.#recordLength > this.#recordLimit) {
			this.#dropLimitOverflow(
				chunk,
				resumeAfterIndex,
				location,
				'record exceeds configured limit',
				this.#recordLimit,
			)
		}
	}

	#checkBufferLimits(chunk: string, resumeAfterIndex: number, location: Position): void {
		if (this.#fieldLimit !== undefined && this.#fieldLength > this.#fieldLimit) {
			this.#dropLimitOverflow(
				chunk,
				resumeAfterIndex,
				location,
				'field exceeds configured limit',
				this.#fieldLimit,
			)
		}
		this.#checkRecordLimit(chunk, resumeAfterIndex, location)
	}

	#decodeRecordText(recordText: string, startPosition: Position, rows: CSVRow[]): boolean {
		const comment = this.#options.comment
		if (comment !== undefined && recordText.startsWith(comment)) return true

		const scanned = scanRecord(
			recordText,
			{ offset: 0, line: startPosition.line, column: startPosition.column },
			this.#options,
		)
		const baseOffset = startPosition.offset
		const shiftedErrors = scanned.errors.map(
			(error) =>
				new CSVError(error.message, {
					code: error.code,
					location: pickDefined({
						line: error.line,
						column: error.column,
						offset: error.offset !== undefined ? baseOffset + error.offset : undefined,
					}),
					...pickDefined({ context: error.context }),
				}),
		)

		if (this.#options.strict) {
			const firstTokenError = shiftedErrors[0]
			if (firstTokenError !== undefined) throw firstTokenError
		}
		for (const error of shiftedErrors) this.#recordError(error)

		if (matchesBlankCSVRecord(scanned.record.fields) && !this.#options.blanks) return true

		const rawRecord: RawRecord = { fields: scanned.record.fields, start: startPosition }

		if (this.#columns.length === 0) {
			const headerResult = deriveHeader([rawRecord], this.#options)
			this.#columns = headerResult.columns
			if (this.#options.strict) {
				const firstHeaderError = headerResult.errors[0]
				if (firstHeaderError !== undefined) throw firstHeaderError
			}
			for (const error of headerResult.errors) this.#recordError(error)
			if (this.#options.header) return true
		}

		if (this.#options.limit > 0 && this.#rowCount >= this.#options.limit) {
			this.#state = 'stopped'
			const limitError = new CSVError('record limit exceeded', {
				code: 'LIMIT_EXCEEDED',
				location: startPosition,
			})
			if (this.#options.strict) throw limitError
			this.#recordError(limitError)
			return false
		}

		const rowIndex = this.#rowCount
		this.#rowCount += 1
		const built = buildRow(rawRecord, this.#columns, this.#options)
		if (built.error !== undefined) {
			const rowError = new CSVError(built.error.message, {
				code: built.error.code,
				location: startPosition,
				context: { ...built.error.context, index: rowIndex },
			})
			if (this.#options.strict) throw rowError
			this.#recordError(rowError)
		}
		if (built.row !== undefined) rows.push(built.row)
		return true
	}

	#recordError(error: CSVError): void {
		if (this.#errors.length < MAX_ERRORS) this.#errors.push(error)
	}
}
