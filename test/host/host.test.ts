import assert from "node:assert/strict"
import { test } from "node:test"
import { assertHost } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../../src/manifest.ts"

const context = (version: string, options: Readonly<Record<string, unknown>> = {}) => ({ app: { version }, options })

test("the exact 2.6.7 beta host starts and reports its untested status", () => {
  assert.deepEqual(manifest.plugin.host, { opencode: "2.6.7", tested: [] })
  const status = assertHost(context("2.6.7"), manifest)
  assert.deepEqual({ version: status.version, range: status.range, testedOn: status.testedOn, tested: status.tested }, {
    version: "2.6.7",
    range: "2.6.7",
    testedOn: [],
    tested: false,
  })
  assert.match(status.note ?? "", /OpenCode 2\.6\.7 is the supported target for pdf/)
})

test("an outside host starts and reports untested status, with no option override", () => {
  for (const other of ["2.5.1", "2.6.4", "2.6.5", "2.6.6", "2.7.0", "2.5.0", "3.0.0", "not a version"]) {
    const status = assertHost(context(other), manifest)
    assert.equal(status.version, other)
    assert.equal(status.range, "2.6.7")
    assert.deepEqual(status.testedOn, [])
    assert.equal(status.tested, false)
    assert.match(status.note ?? "", new RegExp(`OpenCode ${other} is untested with pdf`))
    const overridden = assertHost(context(other, { allowUntestedHost: true }), manifest)
    assert.deepEqual(overridden, status)
  }
})

test("a missing required API refuses, naming the missing API", () => {
  const partial = { ...context("2.6.7"), agent: { list: async () => [] } }
  assert.throws(
    () => assertHost(partial, manifest),
    (error: unknown) => error instanceof Error && /^UNAVAILABLE: pdf needs /.test(error.message) && error.message.includes("ctx.agent.transform"),
  )
})
