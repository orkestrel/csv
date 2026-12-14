import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	DISTRIBUTION_RUNTIME_CONDITIONS,
	buildDistributionCases,
	createDistributionSuite,
	readDistributionManifestName,
	readDistributionOutput,
	resolveDistributionTarget,
	runDistributionNode,
	writeDistributionFile,
} from './setupDistribution.js'

const DISTRIBUTION_SUITE = createDistributionSuite()

describe('installed package consumer', () => {
	const cases = buildDistributionCases(DISTRIBUTION_SUITE).map((row) => [row.label, row] as const)

	beforeAll(() => DISTRIBUTION_SUITE.start())

	afterAll(() => DISTRIBUTION_SUITE.destroy())

	it.for(cases)('proves the package %s', async ([, row], context) => {
		const observation = await row.observe(context)
		expect(observation.actual).toStrictEqual(observation.expected)
	})

	it('recognizes branded errors across installed copies and module formats [requires the registry]', (context) => {
		const stage = DISTRIBUTION_SUITE.read(context)
		const copy = join(stage.consumer, 'copy')
		cpSync(stage.installed, copy, { recursive: true })
		const name = readDistributionManifestName(join(stage.installed, 'package.json'))
		const entry = stage.entries.find((candidate) => candidate.subpath === '.')
		const target = resolveDistributionTarget(entry?.mapping, DISTRIBUTION_RUNTIME_CONDITIONS.module)
		if (target === undefined) throw new Error('The package has no import entry')
		const driver = join(stage.consumer, 'errors.mjs')
		writeDistributionFile(
			driver,
			`import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const copies = [await import(process.argv[2]), createRequire(import.meta.url)(process.argv[2]), await import(process.argv[3])]
assert.equal(new Set(copies.map((entry) => entry.CSVError)).size, copies.length)
for (const owner of copies) {
	const error = new owner.CSVError('quoted field', { code: 'BAD_QUOTE', location: { line: 1, column: 2, offset: 1 }, context: { field: 'name' } })
	class Derived extends owner.CSVError {}
	const subclass = new Derived('subclass', { code: 'BAD_QUOTE' })
	subclass.name = 'Derived'
	const brand = Symbol.for('@orkestrel/csv.CSVError')
	const bare = Object.assign(new Error('bare'), { code: 'BAD_QUOTE' })
	Object.defineProperty(bare, brand, { value: bare })
	const plain = { code: 'BAD_QUOTE' }
	Object.defineProperty(plain, brand, { value: plain })
	assert.equal(Object.getOwnPropertyDescriptor(error, brand).enumerable, false)
	assert.equal(Object.getOwnPropertyDescriptor(error, brand).writable, false)
	for (const reader of copies) {
		assert.equal(reader.isCSVError(error), true)
		assert.equal(reader.isCSVError(subclass), true)
		assert.equal(reader.isCSVError(Object.assign(new Error('look-alike'), { code: error.code })), false)
		assert.equal(reader.isCSVError(new Proxy(error, {})), false)
		assert.equal(reader.isCSVError(bare), false)
		assert.equal(reader.isCSVError(plain), false)
	}
}
`,
		)
		const result = runDistributionNode(
			[driver, name, pathToFileURL(join(copy, target)).href],
			stage.consumer,
		)
		expect(readDistributionOutput(result)).toBe('')
		expect(result.status).toBe(0)
	})
})
