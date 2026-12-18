import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { readOptions } from "../../src/options.ts"
import { DarklineRunner, parseDarklineJson } from "../../src/provider/runner.ts"
import { writeFakeDarklineScript } from "../support/handlers.ts"

test("DarklineRunner executes allowlisted subcommands with -- separator, scrubbed env, and NDJSON parsing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-runner-"))
  const modelsDir = join(dir, "models")
  mkdirSync(modelsDir, { recursive: true })
  const fakeBin = writeFakeDarklineScript(dir)
  try {
    const runner = new DarklineRunner({
      options: readOptions({ binaryPath: fakeBin, ocrModelsDir: modelsDir }),
      env: { PATH: process.env.PATH, DUMMY_ENV_VAR: "must-not-reach-child" },
    })

    const st = await runner.checkStatus()
    assert.equal(st.available, true)
    assert.equal(st.version, "darkline 1.0.0-fake")
    assert.equal(st.ocrModelsAvailable, true)
    assert.equal(st.ocrModelsDir, modelsDir)

    const info = await runner.runJson({
      subcommand: "info",
      flags: ["--flag=val"],
      positionals: ["doc.pdf"],
      cwd: dir,
    })
    assert.deepEqual(info.args, ["info", "--json", "--quiet", "--flag=val", "--", "doc.pdf"])
    assert.equal(info.envOcrModels, modelsDir)
    assert.equal(info.envLog, "")
    assert.equal(info.envDummyUnwanted, null)

    const text = await runner.runJson({
      subcommand: "text",
      positionals: ["doc.pdf"],
      cwd: dir,
    })
    assert.equal(Array.isArray(text.records), true)
    assert.equal((text.records as unknown[]).length, 2)

    await assert.rejects(
      () => runner.runJson({ subcommand: "scan", cwd: dir }),
      (err: unknown) => err instanceof SourceError && err.code === "PERMISSION_DENIED",
    )
    await assert.rejects(
      () => runner.runJson({ subcommand: "info", flags: ["--simulate-exit-2"], cwd: dir }),
      (err: unknown) => err instanceof SourceError && err.code === "INPUT_INVALID",
    )
    await assert.rejects(
      () => runner.runJson({ subcommand: "info", flags: ["--simulate-exit-5"], cwd: dir }),
      (err: unknown) => err instanceof SourceError && err.code === "PERMISSION_DENIED",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("parseDarklineJson handles objects, arrays, and rejects malformed output", () => {
  assert.deepEqual(parseDarklineJson('{"ok":true}\n'), { ok: true })
  assert.deepEqual(parseDarklineJson('{"p":1}\n{"p":2}\n'), { records: [{ p: 1 }, { p: 2 }] })
  assert.throws(
    () => parseDarklineJson("{bad-json"),
    (err: unknown) => err instanceof SourceError && err.code === "UNAVAILABLE",
  )
})
