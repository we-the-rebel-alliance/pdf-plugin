import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { manifest, packageName } from "../../src/manifest.ts"
import { createTempWorkspace, normaliseWorkspace, run, runtimeFor } from "../support/handlers.ts"

interface Fixture {
  readonly plugin: string
  readonly namespace: string
  readonly events: { readonly emitted: readonly string[]; readonly status: unknown }
  readonly actions: ReadonlyArray<{
    readonly id: string
    readonly preview: { readonly answer: { readonly output: unknown; readonly changes: unknown; readonly cost: unknown; readonly trust: unknown } }
    readonly commit: { readonly answer: unknown }
  }>
  readonly rpc: { readonly inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>> }
}

const fixture = JSON.parse(readFileSync(new URL("../../fixtures/conformance.json", import.meta.url), "utf8")) as Fixture

test("the fixture was recorded for this package and matches status and actions", async () => {
  assert.equal(fixture.plugin, packageName)
  assert.equal(fixture.namespace, manifest.plugin.summary)

  const ws = createTempWorkspace("pdf-fixture-test-")
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const status = await run(handlers, "status", {})
    assert.deepEqual(status, fixture.events.status)

    const actionById = new Map(manifest.actions.map((action) => [action.id, action]))
    assert.equal(fixture.actions.length, manifest.actions.length)
    for (const recorded of fixture.actions) {
      const action = actionById.get(recorded.id)
      assert.ok(action !== undefined, `missing manifest action ${recorded.id}`)
      const input = fixture.rpc.inputs[action.preview]
      assert.ok(input !== undefined, `missing rpc input for ${action.preview}`)
      const preview = (await run(handlers, action.preview, input)) as {
        output: unknown
        changes: unknown
        cost: unknown
        trust: unknown
      }
      assert.deepEqual(
        { output: preview.output, changes: preview.changes, cost: preview.cost, trust: preview.trust },
        recorded.preview.answer,
      )
      const commit = await run(handlers, action.commit, { planId: `plan_fixture_${action.commit}` }, { plan: preview })
      // The workspace's own absolute path is written as `<workspace>`, so the recording is not tied to one machine.
      assert.deepEqual(normaliseWorkspace(commit, ws.dir), recorded.commit.answer)
    }
  } finally {
    ws.cleanup()
  }
})
