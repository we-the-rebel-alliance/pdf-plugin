/**
 * Real pinned Darkline verification for the synthetic form, redaction, OCR and replay requirements.
 *
 * The fixture is generated locally with Node built-ins. Outputs are reopened with the independent readers in
 * `test/support/pdf-inspection.ts`, not by trusting the writer. The six file actions are committed, replayed with the
 * same planId, replayed again after a registration/journal restart, and interrupted mid-commit in a child process.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, watch, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import { readOptions } from "../../src/options.ts"
import { createDarklineProvider } from "../../src/provider/darkline.ts"
import { DarklineRunner } from "../../src/provider/runner.ts"
import { run, isolateTelemetry } from "../support/handlers.ts"
import { openPdfRegistration } from "../support/pdf-host.ts"
import {
  SYNTHETIC,
  decodePng,
  extractPdfText,
  makeSyntheticPdf,
  pdfContainsAscii,
  pdfHasImageObject,
  pdfPageCount,
  pngDarkPixels,
  pngDiff,
  readPdfFormFields,
} from "../support/pdf-inspection.ts"

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex")

function darklineBinary(t: { skip: (message: string) => void }): string | undefined {
  const binaryPath = process.env.DARKLINE_BIN ?? process.env.PDF_DARKLINE_BIN
  if (binaryPath === undefined || binaryPath === "" || !existsSync(binaryPath)) {
    t.skip("DARKLINE_BIN is not set")
    return undefined
  }
  return binaryPath
}

function realRuntime(workspaceDir: string, binaryPath: string) {
  const provider = createDarklineProvider(
    new DarklineRunner({ options: readOptions({ access: "all", binaryPath }) }),
  )
  const handlers = handlersFor({
    workspace: { directory: workspaceDir },
    provider,
    manifest,
    version,
    hostVersion: "2.6.7",
  })
  return { provider, handlers }
}

interface ReplayScenario {
  readonly name: string
  readonly planMethod: string
  readonly commitMethod: string
  readonly input: (folder: string) => Record<string, unknown>
  readonly expected: (folder: string) => readonly string[]
}

const SCENARIOS: readonly ReplayScenario[] = [
  {
    name: "render",
    planMethod: "plan_render",
    commitMethod: "render",
    input: (folder) => ({ file: "synthetic.pdf", pages: "1-2", output: `${folder}/page-{page}.png`, dpi: 72 }),
    expected: (folder) => [`${folder}/page-1.png`, `${folder}/page-2.png`],
  },
  {
    name: "transform",
    planMethod: "plan_transform",
    commitMethod: "transform",
    input: (folder) => ({
      op: "compress",
      files: ["synthetic.pdf"],
      outPath: `${folder}/compressed.pdf`,
      images: true,
      quality: 70,
    }),
    expected: (folder) => [`${folder}/compressed.pdf`],
  },
  {
    name: "export",
    planMethod: "plan_export",
    commitMethod: "export",
    input: (folder) => ({ file: "synthetic.pdf", to: "md", outPath: `${folder}/synthetic.md` }),
    expected: (folder) => [`${folder}/synthetic.md`],
  },
  {
    name: "annotate",
    planMethod: "plan_annotate",
    commitMethod: "annotate",
    input: (folder) => ({
      op: "stamp",
      file: "synthetic.pdf",
      outPath: `${folder}/stamped.pdf`,
      text: "DRAFT",
    }),
    expected: (folder) => [`${folder}/stamped.pdf`],
  },
  {
    name: "form",
    planMethod: "plan_form",
    commitMethod: "form",
    input: (folder) => ({
      op: "fill",
      file: "synthetic.pdf",
      outPath: `${folder}/filled.pdf`,
      fields: { [SYNTHETIC.fieldName]: SYNTHETIC.fieldValue },
    }),
    expected: (folder) => [`${folder}/filled.pdf`],
  },
  {
    name: "redact",
    planMethod: "plan_redact",
    commitMethod: "redact",
    input: (folder) => ({
      file: "synthetic.pdf",
      outPath: `${folder}/redacted.pdf`,
      text: [SYNTHETIC.phrase],
      pattern: ["email"],
    }),
    expected: (folder) => [`${folder}/redacted.pdf`],
  },
]

function isFailed(value: unknown): value is { readonly type: "failed"; readonly data?: { readonly code?: string } } {
  return typeof value === "object" && value !== null && (value as { readonly type?: unknown }).type === "failed"
}

function outputFiles(directory: string): string[] {
  if (!existsSync(directory)) return []
  const found: string[] = []
  const walk = (at: string, prefix: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".pdf-plugin-work")) walk(join(at, entry.name), relative)
      } else {
        found.push(relative)
      }
    }
  }
  walk(directory, "")
  return found.sort()
}

function inventory(directory: string): readonly string[] {
  const files = outputFiles(directory).map((relative) => `${relative}:${sha256(readFileSync(join(directory, relative)))}`)
  const work = readdirSync(directory).filter((name) => name.startsWith(".pdf-plugin-work"))
  return [...files, ...work.map((name) => `work:${name}`)].sort()
}

test("real pinned darkline fills a synthetic field and an independent reader reopens the value with the source digest unchanged", async (t) => {
  const binaryPath = darklineBinary(t)
  if (binaryPath === undefined) return
  const dir = mkdtempSync(join(tmpdir(), "pdf-real-form-"))
  try {
    const source = join(dir, "synthetic.pdf")
    writeFileSync(source, makeSyntheticPdf())
    const sourceDigest = sha256(readFileSync(source))
    const extractedSource = extractPdfText(readFileSync(source))
    assert.equal(pdfPageCount(readFileSync(source)), 2)
    assert.equal(extractedSource.pages.length, 2)
    assert.match(extractedSource.pages[0] ?? "", /KEEP-CONTROL-PAGE-ONE/)
    assert.match(extractedSource.pages[0] ?? "", new RegExp(SYNTHETIC.phrase))
    assert.match(extractedSource.pages[0] ?? "", /example-user@example\.test/)
    assert.equal(extractedSource.pages[1], "", "the scanned control page must have no selectable text")
    assert.equal(pdfHasImageObject(readFileSync(source)), true, "the scanned control page must be an image")
    assert.deepEqual(readPdfFormFields(readFileSync(source)), { [SYNTHETIC.fieldName]: "" })

    const { handlers } = realRuntime(dir, binaryPath)
    const plan = await run(handlers, "plan_form", {
      op: "fill",
      file: "synthetic.pdf",
      outPath: "outputs/filled.pdf",
      fields: { [SYNTHETIC.fieldName]: SYNTHETIC.fieldValue },
    })
    await run(handlers, "form", { planId: "plan_real_form" }, { plan })
    const output = readFileSync(join(dir, "outputs/filled.pdf"))
    assert.deepEqual(readPdfFormFields(output), { [SYNTHETIC.fieldName]: SYNTHETIC.fieldValue })
    assert.equal(sha256(readFileSync(source)), sourceDigest, "the source PDF changed after filling")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("real pinned darkline redaction removes a phrase from text and render while the scanned control page stays readable", async (t) => {
  const binaryPath = darklineBinary(t)
  if (binaryPath === undefined) return
  const dir = mkdtempSync(join(tmpdir(), "pdf-real-redact-"))
  try {
    const source = join(dir, "synthetic.pdf")
    const sourceBytes = makeSyntheticPdf()
    writeFileSync(source, sourceBytes)
    const sourceDigest = sha256(sourceBytes)
    const { handlers } = realRuntime(dir, binaryPath)

    const renderPlan = await run(handlers, "plan_render", {
      file: "synthetic.pdf",
      pages: "1-2",
      output: "outputs/source/page-{page}.png",
      dpi: 72,
    })
    await run(handlers, "render", { planId: "plan_real_source_render" }, { plan: renderPlan })

    const plan = (await run(handlers, "plan_redact", {
      file: "synthetic.pdf",
      outPath: "outputs/redacted.pdf",
      text: [SYNTHETIC.phrase],
      pattern: ["email"],
    })) as { readonly changes?: readonly string[]; readonly output?: unknown }
    assert.equal(Array.isArray(plan.changes), true)
    await run(handlers, "redact", { planId: "plan_real_redact" }, { plan })

    const redactedBytes = readFileSync(join(dir, "outputs/redacted.pdf"))
    const extracted = extractPdfText(redactedBytes)
    assert.equal(extracted.pages.length, 2)
    assert.equal(extracted.pages[0]?.includes(SYNTHETIC.phrase), false)
    assert.equal(extracted.pages[0]?.includes(SYNTHETIC.email), false)
    assert.equal(extracted.pages[0]?.includes(SYNTHETIC.keep), true)
    assert.equal(extracted.pages[1], "")
    assert.equal(pdfContainsAscii(redactedBytes, SYNTHETIC.phrase), false, "redacted phrase remained in a PDF stream")
    assert.equal(pdfContainsAscii(redactedBytes, SYNTHETIC.email), false, "redacted email remained in a PDF stream")
    assert.equal(sha256(readFileSync(source)), sourceDigest, "the source PDF changed after redaction")

    const redactedRenderPlan = await run(handlers, "plan_render", {
      file: "outputs/redacted.pdf",
      pages: "1-2",
      output: "outputs/redacted-render/page-{page}.png",
      dpi: 72,
    })
    await run(handlers, "render", { planId: "plan_real_redacted_render" }, { plan: redactedRenderPlan })

    const sourcePage1 = decodePng(readFileSync(join(dir, "outputs/source/page-1.png")))
    const sourcePage2 = decodePng(readFileSync(join(dir, "outputs/source/page-2.png")))
    const redactedPage1 = decodePng(readFileSync(join(dir, "outputs/redacted-render/page-1.png")))
    const redactedPage2 = decodePng(readFileSync(join(dir, "outputs/redacted-render/page-2.png")))

    // The scanned control page is unchanged and still has readable ink.
    assert.ok(pngDarkPixels(sourcePage2) > 500, "the scanned control page rendered blank")
    assert.equal(pngDiff(sourcePage2, redactedPage2).count, 0, "the scanned control page changed after redaction")
    assert.ok(pngDarkPixels(redactedPage2) > 500, "the scanned control page is not readable after redaction")

    // The keep line at the top of page 1 is unchanged, while the redacted lower lines differ and have a filled box.
    const topControl = { x0: 0, y0: 0, x1: sourcePage1.width, y1: 70 }
    assert.ok(pngDarkPixels(sourcePage1, topControl) > 50, "the control line on page 1 rendered blank")
    assert.equal(pngDiff(sourcePage1, redactedPage1, topControl).count, 0, "the keep line on page 1 changed")
    const changed = pngDiff(sourcePage1, redactedPage1)
    assert.ok(changed.count > 200, `redaction did not change the render: ${JSON.stringify(changed)}`)
    assert.ok(changed.minY >= 70, `redaction changed the top control line: ${JSON.stringify(changed)}`)
    const renderedChange = pngDarkPixels(redactedPage1, {
      x0: changed.minX,
      y0: changed.minY,
      x1: changed.maxX + 1,
      y1: changed.maxY + 1,
    })
    const renderedArea = (changed.maxX - changed.minX + 1) * (changed.maxY - changed.minY + 1)
    assert.ok(renderedChange > renderedArea / 4, "the redaction area is not visibly filled")
    assert.equal(sha256(readFileSync(source)), sourceDigest, "the source PDF changed after rendered checks")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("real pinned darkline OCR on the scanned control page when local models are installed", async (t) => {
  const binaryPath = darklineBinary(t)
  if (binaryPath === undefined) return
  const dir = mkdtempSync(join(tmpdir(), "pdf-real-ocr-"))
  try {
    writeFileSync(join(dir, "synthetic.pdf"), makeSyntheticPdf())
    const { provider, handlers } = realRuntime(dir, binaryPath)
    const status = await provider.status()
    if (!status.ocr.ready) {
      const missing = status.ocr.models
        .filter((model) => (model.group === "detection" || model.group === "recognition") && !model.present)
        .map((model) => model.id)
      t.skip(`OCR models not installed (${status.ocr.modelsDir ?? "no model directory"}; missing ${missing.join(", ")})`)
      return
    }
    const answer = await run(handlers, "text", {
      file: "synthetic.pdf",
      pages: "2",
      ocr: "force",
      dpi: 200,
    })
    const serialized = JSON.stringify(answer)
    assert.match(serialized, /SCAN/i, "OCR did not recognise the scanned line")
    assert.match(serialized, /2468/, "OCR did not recognise the scanned number")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("interruption, restart and replay leave no duplicate or partial outputs for all six file actions", async (t) => {
  const binaryPath = darklineBinary(t)
  if (binaryPath === undefined) return
  const restoreTelemetry = isolateTelemetry()
  const dir = mkdtempSync(join(tmpdir(), "pdf-real-replay-"))
  const journalDir = mkdtempSync(join(tmpdir(), "pdf-real-journal-"))
  try {
    const source = join(dir, "synthetic.pdf")
    writeFileSync(source, makeSyntheticPdf())
    const sourceDigest = sha256(readFileSync(source))
    const journalPath = join(journalDir, "execution.sqlite")
    const replayFolder = (name: string): string => `outputs/replay/${name}`
    const expectedReplay = SCENARIOS.flatMap((scenario) => scenario.expected(replayFolder(scenario.name)))

    // First registration: plan, commit and replay each action with the same planId.
    const first = await openPdfRegistration(dir, binaryPath, journalPath)
    const planned: Array<{ readonly scenario: ReplayScenario; readonly planId: string }> = []
    try {
      for (const scenario of SCENARIOS) {
        const folder = replayFolder(scenario.name)
        const preview = await first.call(scenario.planMethod, scenario.input(folder))
        assert.equal(isFailed(preview), false, `${scenario.planMethod} failed: ${JSON.stringify(preview)}`)
        const planId = (preview as { readonly planId?: unknown }).planId
        assert.equal(typeof planId, "string", `${scenario.planMethod} returned no planId`)
        assert.equal(typeof planId === "string", true)
        planned.push({ scenario, planId: planId as string })
      }
      const committed = new Map<string, unknown>()
      for (const item of planned) {
        const answer = await first.call(item.scenario.commitMethod, { planId: item.planId })
        assert.equal(isFailed(answer), false, `${item.scenario.commitMethod} failed: ${JSON.stringify(answer)}`)
        committed.set(item.scenario.name, answer)
        const expected = item.scenario.expected(replayFolder(item.scenario.name))
        const actual = outputFiles(dir).filter((file) => file.startsWith(`outputs/replay/${item.scenario.name}/`))
        assert.deepEqual(actual, [...expected].sort(), `${item.scenario.name} wrote an unexpected output set`)
      }
      assert.deepEqual(outputFiles(dir).filter((file) => file.startsWith("outputs/replay/")), [...expectedReplay].sort())
      assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith(".pdf-plugin-work")), [])
      const afterCommits = inventory(dir)
      assert.equal(sha256(readFileSync(source)), sourceDigest)

      for (const item of planned) {
        const replay = await first.call(item.scenario.commitMethod, { planId: item.planId })
        assert.equal(isFailed(replay), false, `${item.scenario.commitMethod} replay failed: ${JSON.stringify(replay)}`)
        assert.deepEqual(replay, committed.get(item.scenario.name), `${item.scenario.commitMethod} replay changed the answer`)
      }
      assert.deepEqual(inventory(dir), afterCommits, "immediate replay changed the output inventory")
      assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith(".pdf-plugin-work")), [])
    } finally {
      await first.dispose()
    }

    // Simulated restart: reopen the same journal and workspace, replay each planId again.
    const restarted = await openPdfRegistration(dir, binaryPath, journalPath)
    try {
      const afterRestartReplay = inventory(dir)
      for (const item of planned) {
        const replay = await restarted.call(item.scenario.commitMethod, { planId: item.planId })
        assert.equal(isFailed(replay), false, `${item.scenario.commitMethod} restart replay failed: ${JSON.stringify(replay)}`)
      }
      assert.deepEqual(inventory(dir), afterRestartReplay, "restart replay changed the output inventory")
      assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith(".pdf-plugin-work")), [])
      assert.deepEqual(outputFiles(dir).filter((file) => file.startsWith("outputs/replay/")), [...expectedReplay].sort())
      assert.equal(sha256(readFileSync(source)), sourceDigest)
    } finally {
      await restarted.dispose()
    }

    // Interruption: kill a real commit subprocess as soon as its private stage exists, then restart and replay.
    const worker = fileURLToPath(new URL("../support/commit-worker.ts", import.meta.url))
    for (const scenario of SCENARIOS) {
      const interruptDir = mkdtempSync(join(tmpdir(), `pdf-real-interrupt-${scenario.name}-`))
      const journalForScenario = join(journalDir, `interrupt-${scenario.name}.sqlite`)
      const folder = `outputs/interrupted/${scenario.name}`
      const expected = scenario.expected(folder)
      try {
        writeFileSync(join(interruptDir, "synthetic.pdf"), makeSyntheticPdf())
        const planner = await openPdfRegistration(interruptDir, binaryPath, journalForScenario)
        let planId: string
        try {
          const preview = await planner.call(scenario.planMethod, scenario.input(folder))
          assert.equal(isFailed(preview), false, `${scenario.planMethod} failed: ${JSON.stringify(preview)}`)
          const id = (preview as { readonly planId?: unknown }).planId
          assert.equal(typeof id, "string")
          planId = id as string
        } finally {
          await planner.dispose()
        }

        const beforeInterrupt = outputFiles(interruptDir)
        const child = spawn(process.execPath, [worker, interruptDir, binaryPath, journalForScenario, scenario.commitMethod, planId], {
          stdio: ["ignore", "pipe", "pipe"],
        })
        let exited = false
        let killed = false
        let stageSeen = false
        const exitPromise = new Promise<void>((resolve) => {
          child.once("exit", () => {
            exited = true
            resolve()
          })
        })
        const stagePromise = new Promise<void>((resolve, reject) => {
          const check = (): boolean => {
            const work = readdirSync(interruptDir).find((name) => name.startsWith(".pdf-plugin-work"))
            if (work !== undefined) {
              stageSeen = true
              if (!exited && child.exitCode === null && child.signalCode === null) {
                child.kill("SIGKILL")
                killed = true
              }
              resolve()
              return true
            }
            return false
          }
          if (check()) return
          const watcher = watch(interruptDir, () => {
            if (check()) {
              watcher.close()
              clearTimeout(timer)
              clearInterval(poll)
            }
          })
          const poll = setInterval(() => {
            if (check()) {
              watcher.close()
              clearTimeout(timer)
              clearInterval(poll)
            } else if (exited) {
              watcher.close()
              clearTimeout(timer)
              clearInterval(poll)
              reject(new Error(`${scenario.commitMethod} exited before its stage appeared`))
            }
          }, 1)
          const timer = setTimeout(() => {
            watcher.close()
            clearInterval(poll)
            reject(new Error(`${scenario.commitMethod} stage did not appear`))
          }, 10_000)
        })
        await stagePromise
        await exitPromise
        await new Promise((resolve) => setTimeout(resolve, 150))
        assert.equal(stageSeen, true)
        assert.equal(killed, true, `${scenario.commitMethod} completed before interruption; the probe was inconclusive`)

        for (const target of expected) {
          assert.equal(existsSync(join(interruptDir, target)), false, `interrupted ${scenario.commitMethod} left a partial output ${target}`)
        }
        const afterInterrupt = outputFiles(interruptDir).filter((file) => file.startsWith(`outputs/interrupted/${scenario.name}/`))
        assert.deepEqual(afterInterrupt, [])

        const recovered = await openPdfRegistration(interruptDir, binaryPath, journalForScenario)
        try {
          const replay = await recovered.call(scenario.commitMethod, { planId })
          assert.equal(isFailed(replay), true, `replaying an interrupted ${scenario.commitMethod} must not run it again`)
          assert.equal((replay as { readonly data?: { readonly code?: string } }).data?.code, "PLAN_USED")
          for (const target of expected) {
            assert.equal(existsSync(join(interruptDir, target)), false, `restart replay of interrupted ${scenario.commitMethod} wrote ${target}`)
          }
        } finally {
          await recovered.dispose()
        }
        assert.deepEqual(
          outputFiles(interruptDir).filter((file) => file.startsWith(`outputs/interrupted/${scenario.name}/`)),
          [],
          `restart left partial files for ${scenario.commitMethod}`,
        )
        assert.ok(beforeInterrupt.every((file) => existsSync(join(interruptDir, file))))
        assert.equal(sha256(readFileSync(join(interruptDir, "synthetic.pdf"))), sourceDigest)
      } finally {
        rmSync(interruptDir, { recursive: true, force: true })
      }
    }
    // Successful outputs from the replay section are still intact and were not duplicated by interruption.
    assert.equal(outputFiles(dir).filter((file) => file.startsWith("outputs/replay/")).length, expectedReplay.length)
    assert.equal(sha256(readFileSync(source)), sourceDigest, "the source PDF changed during replay or interruption")
  } finally {
    restoreTelemetry()
    rmSync(dir, { recursive: true, force: true })
    rmSync(journalDir, { recursive: true, force: true })
  }
})
