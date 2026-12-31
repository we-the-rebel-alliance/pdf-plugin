/**
 * Real pinned Darkline verification for the synthetic form, redaction, OCR and replay requirements.
 *
 * The fixture is generated locally with Node built-ins. Outputs are reopened with the independent readers in
 * `test/support/pdf-inspection.ts`, not by trusting the writer. The six file actions are committed, replayed with the
 * same planId, replayed again after a registration/journal restart, and interrupted mid-commit in a child process.
 */
import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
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

function testOcrModelsDir(): string | undefined {
  const value = process.env.DARKLINE_TEST_MODELS ?? process.env.READER_OCR_MODELS
  return value === undefined || value === "" ? undefined : value
}

function realRuntime(workspaceDir: string, binaryPath: string) {
  const ocrModelsDir = testOcrModelsDir()
  const provider = createDarklineProvider(
    new DarklineRunner({
      options: readOptions({
        access: "all",
        binaryPath,
        ...(ocrModelsDir === undefined ? {} : { ocrModelsDir }),
      }),
    }),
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
  const entries: string[] = []
  const walk = (at: string, prefix: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        entries.push(`dir:${relative}`)
        walk(join(at, entry.name), relative)
      } else {
        entries.push(`file:${relative}:${sha256(readFileSync(join(at, entry.name)))}`)
      }
    }
  }
  walk(directory, "")
  return entries.sort()
}

function directChildren(pid: number): number[] {
  try {
    return readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8")
      .trim()
      .split(/\s+/u)
      .filter((value) => value !== "")
      .map(Number)
  } catch {
    return []
  }
}

function isDarklineProcess(pid: number, binaryPath: string): boolean {
  try {
    const argv = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter((value) => value !== "")
    const executable = argv[0] ?? ""
    return executable === binaryPath || basename(executable) === basename(binaryPath)
  } catch {
    return false
  }
}

test("the independent PDF reader reads only fields reachable through AcroForm", () => {
  const active = makeSyntheticPdf()
  assert.deepEqual(readPdfFormFields(active), { [SYNTHETIC.fieldName]: "" })
  const detached = makeSyntheticPdf({ detachedFieldValue: "detached-value" })
  assert.equal(pdfContainsAscii(detached, "detached-value"), true, "the detached field was not present in the PDF")
  assert.deepEqual(readPdfFormFields(detached), { [SYNTHETIC.fieldName]: "" }, "a detached field must not be read as a form field")
})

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
    // The rendered phrase target region changes from glyphs on white to a solid redaction box.
    const phraseRegion = { x0: 51, y0: 74, x1: 281, y1: 86 }
    const phraseArea = (phraseRegion.x1 - phraseRegion.x0) * (phraseRegion.y1 - phraseRegion.y0)
    const sourcePhraseInk = pngDarkPixels(sourcePage1, phraseRegion)
    assert.ok(sourcePhraseInk > 100, `the phrase did not render in the target region: ${sourcePhraseInk}`)
    assert.ok(sourcePhraseInk < phraseArea / 2, `the phrase target region is unexpectedly solid: ${sourcePhraseInk}`)
    const redactedPhraseInk = pngDarkPixels(redactedPage1, phraseRegion)
    assert.equal(
      redactedPhraseInk,
      phraseArea,
      `the rendered phrase target region still has uncovered pixels: ${redactedPhraseInk}/${phraseArea}`,
    )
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
    const committed = new Map<string, unknown>()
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
    const beforeRestartInventory = inventory(dir)

    // Simulated restart: reopen the same journal and workspace, replay each planId again.
    const restarted = await openPdfRegistration(dir, binaryPath, journalPath)
    try {
      for (const item of planned) {
        const replay = await restarted.call(item.scenario.commitMethod, { planId: item.planId })
        assert.equal(isFailed(replay), false, `${item.scenario.commitMethod} restart replay failed: ${JSON.stringify(replay)}`)
        assert.deepEqual(replay, committed.get(item.scenario.name), `${item.scenario.commitMethod} restart replay changed the answer`)
      }
      assert.deepEqual(inventory(dir), beforeRestartInventory, "restart replay changed the output inventory")
      assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith(".pdf-plugin-work")), [])
      assert.deepEqual(outputFiles(dir).filter((file) => file.startsWith("outputs/replay/")), [...expectedReplay].sort())
      assert.equal(sha256(readFileSync(source)), sourceDigest)
    } finally {
      await restarted.dispose()
    }

    // Interruption: kill a real commit subprocess after its Darkline runtime starts, then restart and replay.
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

        const child: ChildProcess = spawn(
          process.execPath,
          [worker, interruptDir, binaryPath, journalForScenario, scenario.commitMethod, planId],
          {
            stdio: ["ignore", "pipe", "pipe"],
            detached: true,
          },
        )
        const workerPid: number | undefined = child.pid
        if (workerPid === undefined) throw new Error(`${scenario.commitMethod} worker has no pid`)
        let exited = false
        let killed = false
        let runtimeStarted = false
        let runtimePid: number | undefined
        let stageSeen = false
        const exitPromise = new Promise<void>((resolve) => {
          child.once("exit", () => {
            exited = true
            resolve()
          })
        })
        const runningPromise = new Promise<void>((resolve, reject) => {
          let timer: ReturnType<typeof setInterval> | undefined
          let timeout: ReturnType<typeof setTimeout> | undefined
          const finish = (): void => {
            if (timer !== undefined) clearInterval(timer)
            if (timeout !== undefined) clearTimeout(timeout)
          }
          const check = (): boolean => {
            if (exited) {
              finish()
              reject(new Error(`${scenario.commitMethod} exited before its Darkline runtime started`))
              return true
            }
            if (readdirSync(interruptDir).some((name) => name.startsWith(".pdf-plugin-work"))) stageSeen = true
            const runtime = directChildren(workerPid).find((pid) => isDarklineProcess(pid, binaryPath))
            if (runtime !== undefined) {
              runtimeStarted = true
              runtimePid = runtime
              if (!exited && child.exitCode === null && child.signalCode === null) {
                try {
                  process.kill(-workerPid, "SIGKILL")
                } catch {
                  // The worker exited between the check and the signal.
                }
                killed = true
              }
              finish()
              resolve()
              return true
            }
            return false
          }
          if (check()) return
          timer = setInterval(() => {
            check()
          }, 1)
          timeout = setTimeout(() => {
            finish()
            reject(new Error(`${scenario.commitMethod} Darkline runtime did not start`))
          }, 10_000)
        })
        await runningPromise
        await exitPromise
        if (runtimePid !== undefined) {
          const deadline = Date.now() + 2_000
          while (existsSync(`/proc/${runtimePid}`) && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 5))
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
        assert.equal(stageSeen, true, `${scenario.commitMethod} stage was not created`)
        assert.equal(runtimeStarted, true, `${scenario.commitMethod} Darkline runtime never started`)
        assert.equal(killed, true, `${scenario.commitMethod} completed before interruption; the probe was inconclusive`)

        for (const target of expected) {
          assert.equal(existsSync(join(interruptDir, target)), false, `interrupted ${scenario.commitMethod} left a partial output ${target}`)
        }
        assert.deepEqual(outputFiles(interruptDir), ["synthetic.pdf"], `interrupted ${scenario.commitMethod} exposed partial outputs`)
        const afterInterruptInventory = inventory(interruptDir)
        assert.ok(
          afterInterruptInventory.some((entry) => entry.includes(".pdf-plugin-work")),
          `${scenario.commitMethod} interruption left no private stage entry to inspect`,
        )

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
          inventory(interruptDir),
          afterInterruptInventory,
          `restart changed staged partial files or outputs for ${scenario.commitMethod}`,
        )
        assert.deepEqual(outputFiles(interruptDir), ["synthetic.pdf"], `restart left partial outputs for ${scenario.commitMethod}`)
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
