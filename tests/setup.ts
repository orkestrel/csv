// Base test setup — environment-agnostic helpers loaded first by every
// Vitest project. Keep this file free of `node:*`, of `document` / `window` /
// Vue, AND guard-agnostic — it must NOT import from `@src/core` so it can be
// shared by tests that exercise different layers of the CSV surface.

// ── Deterministic randomness ──────────────────────────────────────────────────
// The single house seed for tests that need generated/random input. Keeping
// the seed centralized here means every suite that wants determinism uses the
// same starting point.
export const TEST_SEED = 42

/** Describes a row carrying a string name. */
export interface NamedRow {
	readonly name: string
}

/** Accepts a record carrying a string `name`, and nothing else. */
export function isNamedRow(value: unknown): value is NamedRow {
	return (
		typeof value === 'object' &&
		value !== null &&
		'name' in value &&
		typeof Reflect.get(value, 'name') === 'string'
	)
}

/** Reports whether a numeric read returns the original text. */
export function survivesNumericRead(text: string): boolean {
	const value = Number(text)
	return Number.isFinite(value) && String(value) === text
}

// ── Assert-and-narrow ──────────────────────────────────────────────────────────

/**
 * Asserts that `value` satisfies `guard` and returns it narrowed to `T` —
 * throws with a clear message when the guard rejects, so a test reads the
 * narrowed value directly instead of an `as` cast or an `if`-guarded
 * `expect`, which the coding rules forbid.
 *
 * @param guard - The total type guard to narrow with
 * @param value - The candidate value (typically a parse/render result)
 * @returns `value`, narrowed to `T`
 *
 * @example
 * ```ts
 * const row = assertAndNarrow(isRecord, parsed.rows[0])
 * ```
 */
export function assertAndNarrow<T>(guard: (value: unknown) => value is T, value: unknown): T {
	if (!guard(value))
		throw new Error(`expected value to satisfy guard, got ${JSON.stringify(value)}`)
	return value
}

// ── Deterministic boundary CSV builders ────────────────────────────────────
// Pure string/data builders producing the classic CSV edge cases so parser
// and renderer tests share one source of boundary fixtures instead of
// hand-rolling them inline.

/**
 * Builds a quoted CSV field containing a delimiter, a CR, an LF, and an
 * escaped quote — the canonical field that forces quoting and exercises
 * embedded newline / escape handling in one fixture.
 *
 * @returns A single quoted CSV field, delimiter-and-newline-safe as written
 *
 * @example
 * ```ts
 * const field = buildQuotedField() // '"a,b\r\nc""d"'
 * ```
 */
export function buildQuotedField(): string {
	return '"a,b\r\nc""d"'
}

/**
 * Builds a ragged CSV document — a three-column header, one row with fewer
 * fields than the header, and one row with more.
 *
 * @returns CSV text with a short row and a long row relative to its header
 *
 * @example
 * ```ts
 * const csv = buildRaggedCSV()
 * ```
 */
export function buildRaggedCSV(): string {
	return 'a,b,c\n1,2\n1,2,3,4'
}

/**
 * Builds a CSV document whose records are separated by every newline
 * convention in one document — CRLF, bare LF, and bare CR.
 *
 * @returns CSV text mixing `\r\n`, `\n`, and `\r` record separators
 *
 * @example
 * ```ts
 * const csv = buildMixedNewlineCSV()
 * ```
 */
export function buildMixedNewlineCSV(): string {
	return 'a,b\r\n1,2\n3,4\r5,6'
}

/**
 * Lists the classic type-inference trap strings — values that LOOK numeric or
 * boolean-ish but must not silently coerce in a naive inferrer (a leading
 * zero, a phone number, scientific notation, a hex literal, an
 * out-of-range integer, `NaN` / `Infinity` as text, an ambiguous date, a
 * decimal comma).
 *
 * @returns One header plus one row per trap value
 *
 * @example
 * ```ts
 * const csv = buildInferenceTraps()
 * ```
 */
export function buildInferenceTraps(): string {
	const traps = [
		'007',
		'+1 (555) 0123',
		'1e5',
		'0x1F',
		'9999999999999999999',
		'NaN',
		'Infinity',
		'01/02/03',
		'3,14',
	]
	return ['value', ...traps].join('\n')
}

/** Splits `text` deterministically into non-empty chunks using an LCG seeded by `seed`. */
export function sliceSeededText(text: string, seed: number): readonly string[] {
	const chunks: string[] = []
	let state = seed >>> 0
	let offset = 0
	for (let step = 0; step <= text.length && offset < text.length; step += 1) {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0
		const width = 1 + (state % 19)
		chunks.push(text.slice(offset, offset + width))
		offset += width
	}
	return chunks
}

/** Builds an array proxy whose `length` getter returns `length`. */
export function buildLengthProxy(length: number): ReadonlyArray<Record<string, unknown>> {
	return new Proxy([{ a: 1 }], {
		get(target, key, receiver) {
			if (key === 'length') return length
			return Reflect.get(target, key, receiver)
		},
	})
}

/** Builds an array proxy whose `length` getter throws an `Error`. */
export function buildThrowingLengthProxy(): ReadonlyArray<Record<string, unknown>> {
	return new Proxy([{ a: 1 }], {
		get(target, key, receiver) {
			if (key === 'length') throw new Error('length fault')
			return Reflect.get(target, key, receiver)
		},
	})
}

/** Builds an array whose slot getter throws an `Error`. */
export function buildThrowingRowArray(): ReadonlyArray<Record<string, unknown>> {
	const rows: Array<Record<string, unknown>> = [{ a: 1 }]
	Object.defineProperty(rows, 0, {
		enumerable: true,
		get() {
			throw new Error('slot fault')
		},
	})
	return rows
}

/** Projects comparable error fields for cross-chunk parser assertions. */
export function shapeCSVError(error: {
	readonly code: string
	readonly line?: number
	readonly column?: number
	readonly offset?: number
	readonly context?: Readonly<Record<string, unknown>>
}) {
	return {
		code: error.code,
		line: error.line,
		column: error.column,
		offset: error.offset,
		context: error.context,
	}
}

/** Builds a row record whose `id` property getter throws a `RangeError`. */
export function buildThrowingCellRow(): Record<string, unknown> {
	const row: Record<string, unknown> = {}
	Object.defineProperty(row, 'id', {
		enumerable: true,
		get() {
			throw new RangeError('cell fault')
		},
	})
	return row
}

/** Builds a row `Proxy` whose `ownKeys` trap throws a `RangeError`. */
export function buildThrowingKeysProxyRow(): Record<string, unknown> {
	return new Proxy(
		{ a: 1 },
		{
			ownKeys() {
				throw new RangeError('keys fault')
			},
		},
	)
}
