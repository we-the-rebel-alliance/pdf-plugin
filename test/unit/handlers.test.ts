import assert from "node:assert/strict"
import { test } from "node:test"
import { RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { readOptions } from "../../src/options.ts"
import { createDarklineProvider } from "../../src/provider/darkline.ts"
import { DarklineRunner } from "../../src/provider/runner.ts"
import { createTempWorkspace, run, runtimeFor, writeFakeDarklineScript } from "../support/handlers.ts"

test("status reports ready when darkline is available and error when missing", async () => {
  const ws = createTempWorkspace()
  try {
    const ready = runtimeFor(ws.workspace)
    const ok = (await run(ready.handlers, "status", {})) as { state: string; accounts: unknown[]; nextStep: string | null }
    assert.equal(ok.state, "ready")
    assert.deepEqual(ok.accounts, [])
    assert.equal(ok.nextStep, null)

    const missing = runtimeFor(ws.workspace, {
      available: false,
      ocrModelsAvailable: false,
      problem: "darkline CLI binary was not found.",
    })
    const err = (await run(missing.handlers, "status", {})) as { state: string; nextStep: string | null }
    assert.equal(err.state, "error")
    assert.match(err.nextStep ?? "", /darkline/)
  } finally {
    ws.cleanup()
  }
})

test("read handlers return untrusted data and enforce workspace path confinement", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)

    const info = (await run(handlers, "info", { file: "sample.pdf", sections: ["info", "outline"] })) as Record<string, unknown>
    assert.equal(info.trust, "untrusted")
    assert.equal(info.file, "sample.pdf")

    const text = (await run(handlers, "text", { file: "sample.pdf", format: "markdown", ocr: "auto" })) as Record<string, unknown>
    assert.equal(text.trust, "untrusted")

    const search = (await run(handlers, "search", { mode: "find", files: ["sample.pdf"], pattern: "email" })) as Record<string, unknown>
    assert.equal(search.trust, "untrusted")

    const diff = (await run(handlers, "diff", { left: "sample.pdf", right: "other.pdf", textOnly: true })) as Record<string, unknown>
    assert.equal(diff.trust, "untrusted")

    await assert.rejects(
      () => run(handlers, "info", { file: "../outside.pdf" }),
      (err: unknown) => err instanceof RegisterError && /INPUT_INVALID:/.test(err.message),
    )
  } finally {
    ws.cleanup()
  }
})

test("every action previews without writing, commits with its plan, and rejects mismatched plans", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers, calls } = runtimeFor(ws.workspace)

    const cases: Array<{
      readonly plan: string
      readonly commit: string
      readonly input: Record<string, unknown>
      readonly expectedOp: string
      readonly expectedPath: string
    }> = [
      { plan: "plan_render", commit: "render", input: { file: "sample.pdf", pages: "1" }, expectedOp: "render", expectedPath: "outputs/pdf" },
      { plan: "plan_transform", commit: "transform", input: { op: "merge", files: ["sample.pdf", "other.pdf"], outPath: "outputs/merged.pdf" }, expectedOp: "merge", expectedPath: "outputs/merged.pdf" },
      { plan: "plan_export", commit: "export", input: { file: "sample.pdf", format: "markdown", outPath: "outputs/sample.md" }, expectedOp: "export:markdown", expectedPath: "outputs/sample.md" },
      { plan: "plan_annotate", commit: "annotate", input: { op: "stamp", file: "sample.pdf", outPath: "outputs/stamped.pdf", text: "CONFIDENTIAL" }, expectedOp: "stamp", expectedPath: "outputs/stamped.pdf" },
      { plan: "plan_form", commit: "form", input: { op: "fill", file: "sample.pdf", outPath: "outputs/filled.pdf", fields: { name: "Ada" } }, expectedOp: "form:fill", expectedPath: "outputs/filled.pdf" },
      { plan: "plan_redact", commit: "redact", input: { file: "sample.pdf", outPath: "outputs/redacted.pdf", pattern: "email" }, expectedOp: "redact", expectedPath: "outputs/redacted.pdf" },
    ]

    for (const item of cases) {
      const callsBefore = calls.length
      const preview = (await run(handlers, item.plan, item.input)) as { method: string; output: { operation: string; outputPath: string }; trust: string }
      assert.equal(calls.length, callsBefore, `${item.plan} must not call provider`)
      assert.equal(preview.method, item.commit)
      assert.equal(preview.trust, "untrusted")
      assert.equal(preview.output.operation, item.expectedOp)
      assert.equal(preview.output.outputPath, item.expectedPath)

      const committed = (await run(handlers, item.commit, { planId: "plan_1" }, { plan: preview })) as {
        output: { operation: string; outputPath: string }
        trust: string
      }
      assert.equal(committed.trust, "untrusted")
      assert.equal(committed.output.operation, item.expectedOp)
      assert.equal(committed.output.outputPath, item.expectedPath)

      await assert.rejects(
        () => run(handlers, item.commit, { planId: "plan_1" }, { plan: { method: "wrong" } }),
        (err: unknown) => err instanceof RegisterError && /PLAN_INVALID:/.test(err.message),
      )
    }
  } finally {
    ws.cleanup()
  }
})

test("createDarklineProvider drives the fake darkline CLI binary end-to-end", async () => {
  const ws = createTempWorkspace()
  try {
    const bin = writeFakeDarklineScript(ws.dir)
    const runner = new DarklineRunner({ options: readOptions({ binaryPath: bin }) })
    const provider = createDarklineProvider(runner)
    const info = await provider.info(ws.workspace, { file: "sample.pdf" })
    assert.equal(info.file, "sample.pdf")
    const red = await provider.redact(ws.workspace, { file: "sample.pdf", outPath: "outputs/red.pdf", match: "secret" })
    assert.deepEqual(red.args, ["redact", "--json", "--quiet", "-o=outputs/red.pdf", "--match=secret", "--", "sample.pdf"])
  } finally {
    ws.cleanup()
  }
})
