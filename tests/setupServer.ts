import type { Matrix, MatrixCase, MatrixRow, MatrixSubject, MatrixValue } from '@orkestrel/test'
import type { EscapeStyle, QuoteStyle, RaggedPolicy } from '@src/core'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureError, resolveRoot } from '@orkestrel/test'
import {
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

/**
 * Clones a matrix with the named row removed.
 *
 * @param matrix - The source matrix.
 * @param id - The row identifier to remove.
 * @returns A shallow clone of `matrix` omitting row `id`.
 */
export function dropMatrixRow(matrix: Matrix, id: string): Matrix {
	const rows = matrix.rows.filter((row) => row.id !== id)
	if (rows.length === matrix.rows.length) {
		throw new Error(`Missing matrix row: ${id}`)
	}
	return { ...matrix, rows }
}

/**
 * Clones a matrix with the named row replaced by `transform`.
 *
 * @param matrix - The source matrix.
 * @param id - The row identifier to replace.
 * @param transform - The pure transform applied to the matching row.
 * @returns A shallow clone of `matrix` carrying the transformed row.
 */
export function replaceMatrixRow(
	matrix: Matrix,
	id: string,
	transform: (row: MatrixRow) => MatrixRow,
): Matrix {
	if (!matrix.rows.some((row) => row.id === id)) {
		throw new Error(`Missing matrix row: ${id}`)
	}
	return {
		...matrix,
		rows: matrix.rows.map((row) => (row.id === id ? transform(row) : row)),
	}
}

/**
 * Clones a matrix with one row's concluded value for `key` set to `value`.
 *
 * @param matrix - The source matrix.
 * @param id - The row identifier to update.
 * @param key - The outcome column name to update or append.
 * @param value - The replacement scalar outcome value.
 * @returns A shallow clone of `matrix` with row `id` concluding `value` for `key`.
 */
export function replaceMatrixOutcome(
	matrix: Matrix,
	id: string,
	key: string,
	value: MatrixValue,
): Matrix {
	return replaceMatrixRow(matrix, id, (row) => ({
		...row,
		outcomes: row.outcomes.some((outcome) => outcome.key === key)
			? row.outcomes.map((outcome) => (outcome.key === key ? { key, value } : outcome))
			: [...row.outcomes, { key, value }],
	}))
}

/**
 * Clones a matrix with one row's `why` rationale replaced.
 *
 * @param matrix - The source matrix.
 * @param id - The row identifier to update.
 * @param why - The replacement rationale text.
 * @returns A shallow clone of `matrix` carrying the updated rationale on row `id`.
 */
export function replaceMatrixWhy(matrix: Matrix, id: string, why: string): Matrix {
	return replaceMatrixRow(matrix, id, (row) => ({ ...row, why }))
}

/**
 * Clones a matrix with an appended conflicting duplicate of row `id`.
 *
 * @param matrix - The source matrix.
 * @param id - The source row identifier to duplicate.
 * @param key - The outcome column name altered on the duplicate row.
 * @param value - The conflicting scalar outcome value.
 * @param duplicate - The duplicate row identifier. Default: `'<scope>-999'`.
 * @returns A shallow clone of `matrix` with the conflicting duplicate row appended.
 */
export function appendMatrixConflict(
	matrix: Matrix,
	id: string,
	key: string,
	value: MatrixValue,
	duplicate = `${matrix.scope}-999`,
): Matrix {
	const source = matrix.rows.find((row) => row.id === id)
	if (source === undefined) {
		throw new Error(`Missing matrix row: ${id}`)
	}
	const updated = replaceMatrixOutcome(
		{ ...matrix, rows: [{ ...source, id: duplicate }] },
		duplicate,
		key,
		value,
	)
	return {
		...matrix,
		rows: [...matrix.rows, ...updated.rows],
	}
}

/**
 * Builds the Cartesian product of named matrix condition axes as flat subjects.
 *
 * @param axes - Ordered map from condition column name to candidate scalar values.
 * @returns Every combination of condition values in axis declaration order.
 */
export function buildMatrixSubjects(
	axes: Readonly<Record<string, readonly MatrixValue[]>>,
): readonly MatrixSubject[] {
	return Object.entries(axes).reduce<readonly MatrixSubject[]>(
		(subjects, [field, values]) =>
			subjects.flatMap((subject) => values.map((value) => ({ ...subject, [field]: value }))),
		[{}],
	)
}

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

	const invalidOpt = captureError(() => resolveParseOptions({ delimiter: 'xx' }))
	cases.push({
		label: 'dialect/invalidOption',
		subject: buildCsvSubject({ area: 'dialect', condition: 'invalidOption' }),
		observed: {
			behavior: isCSVError(invalidOpt) ? 'rejected' : 'accepted',
			errorCode: isCSVError(invalidOpt) ? invalidOpt.code : 'clear',
		},
	})

	// Render cases
	for (const quotes of CSV_QUOTE_STYLES) {
		const delimOut = renderCSV([{ a: 'x,y' }], { header: false, quotes })
		cases.push({
			label: `render/${quotes}/delimiterInField`,
			subject: buildCsvSubject({ area: 'render', quotes, condition: 'delimiterInField' }),
			observed: {
				behavior: delimOut === '"x,y"' ? 'quoted' : 'plain',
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
