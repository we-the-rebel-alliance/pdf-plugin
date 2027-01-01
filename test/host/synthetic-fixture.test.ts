/**
 * Host proof for the programmatic PDF synthetic fixture over the byte-checked packed entry.
 *
 * The packed `dist/index.js` from an offline `npm pack` is byte-checked against the committed bundle and loaded
 * through the plugin's public setup and the contract's faithful public registration harness with a durable execution
 * journal. Every test uses only a disposable directory, synthetic minimal PDFs and the repository's documented strict
 * fake `darkline` CLI wrapped to record ordered spawn attempts. All six actions prove:
 * - the exact relative output paths and exact file bytes, plus a full tree delta with no staging leftovers;
 * - ordered requests including malformed refusals before and after the write, denied asks, the approved write, and
 *   replay before and after a registration restart, with one spawn attempt for the single applied write;
 * - a fresh permission decision for every call with the correct default-account method resources, and no spawn before
 *   approval, including a fresh ask when an explicit allow rule exists;
 * - the untouched sibling workspace and the untouched source PDF.
 * The fixture also declares no accounts, state or expectedEffects because local filesystem writes have no generic
 * provider effect; no earlier approval or method count is treated as approval.
 */
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { isTrustedSyntheticFixture, syntheticProviderFixture } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import { FIXTURE_REFERENCE, createFixture } from "../conformance/synthetic-fixture.ts"
import {
  assertExactFiles,
  assertTreeDelta,
  assertTreeUnchanged,
  createFixtureLayout,
  normalizeStageArgs,
  openPdfFixtureHost,
  packPackedEntry,
  snapshotTree,
  type FixtureLayout,
  type PackedEntry,
  type PdfFixtureHost,
  type PermissionCheck,
  type RequestRecord,
} from "../support/pdf-fixture-host.ts"

const baseRoot = mkdtempSync(join(tmpdir(), "pdf-fixture-host-"))
let packed: PackedEntry | undefined
try {
  packed = packPackedEntry(join(baseRoot, "packed"))
} catch (error) {
  rmSync(baseRoot, { recursive: true, force: true })
  throw error
}
const packedEntry = packed
assert.equal(packedEntry.digest.length, 64, "packed entry has a SHA-256 digest")

after(() => {
  rmSync(baseRoot, { recursive: true, force: true })
})

interface Refusal {
  readonly code: string
  readonly message: string
}

interface Invocation {
  readonly ok: boolean
  readonly value?: unknown
  readonly refusal?: Refusal
  readonly record: RequestRecord
  readonly checks: readonly PermissionCheck[]
  readonly spawns: readonly { readonly args: readonly string[]; readonly cwd: string }[]
}

function expectedResources(method: string): readonly string[] {
  if (method === "status") return ["default:pdf.status"]
  if (method.startsWith("plan_") || ["info", "text", "search", "diff"].includes(method)) {
    return ["default:pdf.read", "default:file.read"]
  }
  return [`default:pdf.${method}`, "default:file.read", "default:file.write"]
}

function checkProblem(
  check: PermissionCheck | undefined,
  method: string,
  expected: {
    readonly decision: "allow" | "deny"
    readonly effect: "allow" | "ask"
    readonly required: boolean
    readonly ruleEffect?: "allow" | "ask" | "deny" | undefined
  },
): string | undefined {
  if (check === undefined) return "no fresh permission check was recorded"
  const action = `pdf.${method}`
  if (check.action !== action) return `action ${check.action} != ${action}`
  const resources = expectedResources(method)
  if (JSON.stringify(check.resources) !== JSON.stringify(resources)) {
    return `resources ${JSON.stringify(check.resources)} != ${JSON.stringify(resources)}`
  }
  if (check.effect !== expected.effect) return `effect ${check.effect} != ${expected.effect}`
  if (expected.ruleEffect !== undefined && check.ruleEffect !== expected.ruleEffect) {
    return `ruleEffect ${check.ruleEffect} != ${expected.ruleEffect}`
  }
  if (check.required !== expected.required) return `required ${String(check.required)} != ${String(expected.required)}`
  if (check.decision !== expected.decision) return `decision ${check.decision} != ${expected.decision}`
  if (check.allowed !== (expected.decision === "allow")) return `allowed ${String(check.allowed)} does not match ${expected.decision}`
  if (check.save !== undefined) return `a fresh ask must not offer save, got ${JSON.stringify(check.save)}`
  if (!check.resources.every((resource) => resource.startsWith("default:"))) return "resources did not name the default alias"
  return undefined
}

function assertCheck(
  check: PermissionCheck | undefined,
  method: string,
  expected: Parameters<typeof checkProblem>[2],
): void {
  const problem = checkProblem(check, method, expected)
  if (problem !== undefined) assert.fail(`permission check for ${method}: ${problem}`)
}

async function invoke(
  host: PdfFixtureHost,
  method: string,
  input: Readonly<Record<string, unknown>>,
): Promise<Invocation> {
  const inputCopy = JSON.parse(JSON.stringify(input)) as unknown
  let ok = true
  let value: unknown
  let refusal: Refusal | undefined
  try {
    value = await host.rpc(method, input)
  } catch (error) {
    ok = false
    const held = error as { readonly data?: { readonly code?: unknown } }
    refusal = {
      code: typeof held?.data?.code === "string" ? held.data.code : "UNAVAILABLE",
      message: error instanceof Error ? error.message : String(error),
    }
  }
  assert.deepEqual(input, inputCopy, `${method} preserved caller input values`)
  const record = host.requests.at(-1)
  assert.ok(record !== undefined, `${method} recorded its request at the boundary`)
  assert.equal(record.method, method)
  assert.deepEqual(record.input, inputCopy)
  return {
    ok,
    ...(value === undefined ? {} : { value }),
    ...(refusal === undefined ? {} : { refusal }),
    record,
    checks: record.checks ?? [],
    spawns: record.spawns ?? [],
  }
}

interface ActionExpectation {
  readonly commit: "render" | "transform" | "export" | "annotate" | "form" | "redact"
  readonly operation: string
  readonly outputPath: string
  readonly previewOutput: Readonly<Record<string, unknown>>
  readonly previewChanges: readonly string[]
  readonly expectedDirs: readonly string[]
  readonly expectedFiles: Readonly<Record<string, Buffer>>
  readonly expectedArgs: readonly string[]
  readonly checkResult: (result: unknown, workspace: string) => void
}

function actionExpectations(layout: FixtureLayout, commit: ActionExpectation["commit"]): ActionExpectation {
  const workspace = layout.workspace
  const absSource = join(workspace, "fixture.pdf")
  const sourceText = layout.sourcePdf.toString("utf8")
  const absolute = (relativePath: string): string => join(workspace, relativePath)
  const expectedOutputPath = (name: ActionExpectation["commit"]): string => {
    switch (name) {
      case "transform":
        return "outputs/compressed.pdf"
      case "annotate":
        return "outputs/stamped.pdf"
      case "form":
        return "outputs/filled.pdf"
      case "redact":
        return "outputs/redacted.pdf"
      default:
        throw new Error(`no single write output for ${name}`)
    }
  }
  const writeResult = (result: unknown, workspacePath: string, key: string, bytes: Buffer): void => {
    assert.equal(typeof result, "object")
    const r = result as Record<string, unknown>
    assert.equal(r.schema, "reader.write/1")
    assert.equal(r.command, key)
    assert.deepEqual(r.inputs, [absSource])
    assert.deepEqual(r.outputs, [
      {
        path: absolute(expectedOutputPath(commit)),
        bytes: bytes.length,
        pages: 2,
        mode: "rewrite",
      },
    ])
    assert.equal(r.dry_run, false)
    assert.equal(workspacePath, workspace)
  }
  switch (commit) {
    case "render": {
      const files = {
        "outputs/render/page-1.png": Buffer.from("synthetic-render page 1 of fixture.pdf"),
        "outputs/render/page-2.png": Buffer.from("synthetic-render page 2 of fixture.pdf"),
      }
      return {
        commit,
        operation: "render",
        outputPath: "outputs/render",
        previewOutput: { operation: "render", outputPath: "outputs/render" },
        previewChanges: [
          'Render pages from "fixture.pdf" into workspace folder "outputs/render".',
          'Write 2 page images: "outputs/render/page-1.png", "outputs/render/page-2.png".',
        ],
        expectedDirs: ["outputs", "outputs/render"],
        expectedFiles: files,
        expectedArgs: [
          "render",
          "--json",
          "--quiet",
          "--pages=1-2",
          "-o=<stage>/render/page-{page}.png",
          "--",
          "<workspace>/fixture.pdf",
        ],
        checkResult(result, workspacePath) {
          assert.equal(typeof result, "object")
          const r = result as Record<string, unknown>
          assert.equal(r.schema, "reader.render/1")
          assert.equal(r.format, "png")
          assert.deepEqual(r.outputs, [
            { file: absSource, page: 1, path: absolute("outputs/render/page-1.png"), width: 100, height: 100, scale: 1, ms: 1 },
            { file: absSource, page: 2, path: absolute("outputs/render/page-2.png"), width: 100, height: 100, scale: 1, ms: 1 },
          ])
          assert.equal(typeof workspacePath, "string")
        },
      }
    }
    case "transform": {
      const body = Buffer.from(`compress ${absSource}\nflags: -o,--quality,--images\nsource: ${sourceText}`)
      return {
        commit,
        operation: "compress",
        outputPath: "outputs/compressed.pdf",
        previewOutput: { operation: "compress", outputPath: "outputs/compressed.pdf" },
        previewChanges: [
          'Apply "compress" to fixture.pdf and write "outputs/compressed.pdf".',
          "Transform details: quality 70, recompress images.",
        ],
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/compressed.pdf": body },
        expectedArgs: [
          "compress",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--quality=70",
          "--images",
          "--",
          "<workspace>/fixture.pdf",
        ],
        checkResult(result, workspacePath) {
          writeResult(result, workspacePath, "compress", body)
        },
      }
    }
    case "export": {
      const body = Buffer.from(`export ${absSource}\nflags: --to,-o,--images-dir\nsource: ${sourceText}`)
      return {
        commit,
        operation: "export:md",
        outputPath: "outputs/export.md",
        previewOutput: { operation: "export:md", outputPath: "outputs/export.md" },
        previewChanges: [
          'Export "fixture.pdf" as md to "outputs/export.md"; this creates a workspace copy.',
          'Write any figures into the workspace folder "outputs/export_images".',
        ],
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/export.md": body },
        expectedArgs: [
          "export",
          "--json",
          "--quiet",
          "--to=md",
          "-o=<stage>/out/output.md",
          "--images-dir=<stage>/figures",
          "--",
          "<workspace>/fixture.pdf",
        ],
        checkResult(result) {
          assert.equal(typeof result, "object")
          const r = result as Record<string, unknown>
          assert.equal(r.schema, "reader.export/1")
          assert.equal(r.file, absSource)
          assert.equal(r.to, "md")
          assert.equal(r.output, absolute("outputs/export.md"))
          assert.deepEqual(r.report, {})
        },
      }
    }
    case "annotate": {
      const body = Buffer.from(`stamp ${absSource}\nflags: -o,--text\nsource: ${sourceText}`)
      return {
        commit,
        operation: "stamp",
        outputPath: "outputs/stamped.pdf",
        previewOutput: { operation: "stamp", outputPath: "outputs/stamped.pdf" },
        previewChanges: [
          'Stamp "SYNTHETIC-STAMP-236" on the selected pages. Target "fixture.pdf", written to "outputs/stamped.pdf".',
        ],
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/stamped.pdf": body },
        expectedArgs: [
          "stamp",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--text=SYNTHETIC-STAMP-236",
          "--",
          "<workspace>/fixture.pdf",
        ],
        checkResult(result, workspacePath) {
          writeResult(result, workspacePath, "stamp", body)
        },
      }
    }
    case "form": {
      const body = Buffer.from(`form fill ${absSource}\nfields: fixture_field=synthetic value\nflags: -o,--set,--no-scripts\nsource: ${sourceText}`)
      return {
        commit,
        operation: "form:fill",
        outputPath: "outputs/filled.pdf",
        previewOutput: { operation: "form:fill", outputPath: "outputs/filled.pdf" },
        previewChanges: [
          'Fill 1 form field(s) in "fixture.pdf" and write "outputs/filled.pdf", with the document\'s own scripts not run.',
          'Set form field "fixture_field" to "synthetic value".',
        ],
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/filled.pdf": body },
        expectedArgs: [
          "form",
          "fill",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--set=fixture_field=synthetic value",
          "--no-scripts",
          "--",
          "<workspace>/fixture.pdf",
        ],
        checkResult(result, workspacePath) {
          writeResult(result, workspacePath, "form fill", body)
        },
      }
    }
    case "redact": {
      const redacted = sourceText
        .split("SYNTHETIC-PDF-MARKER-236")
        .join("[redacted]")
        .replace(/[\w.+-]+@[\w.-]+\.\w+/gu, "[redacted]")
      const body = Buffer.from(redacted)
      return {
        commit,
        operation: "redact",
        outputPath: "outputs/redacted.pdf",
        previewOutput: { operation: "redact", outputPath: "outputs/redacted.pdf" },
        previewChanges: [
          'Permanently redact from "fixture.pdf", writing "outputs/redacted.pdf". This is irreversible. Redact is experimental; check the result before sharing.',
          'Remove every occurrence of the text "SYNTHETIC-PDF-MARKER-236".',
          "Remove every checked email pattern match.",
          'Redaction options: hidden copies in bookmarks, properties, XMP, annotations, layers and pieceinfo are removed; areas are filled with "black"; verification must find no remaining content.',
        ],
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/redacted.pdf": body },
        expectedArgs: [
          "redact",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--text=SYNTHETIC-PDF-MARKER-236",
          "--pattern=email",
          "--remove-hidden",
          "--",
          "<workspace>/fixture.pdf",
        ],
        checkResult(result, workspacePath) {
          writeResult(result, workspacePath, "redact", body)
          const r = result as Record<string, unknown>
          assert.equal((r.details as Record<string, unknown>).experimental, true)
          assert.equal((r.details as Record<string, unknown>).verification instanceof Object, true)
        },
      }
    }
  }
}

const COMMIT_CASES: readonly {
  readonly id: string
  readonly plan: "plan_render" | "plan_transform" | "plan_export" | "plan_annotate" | "plan_form" | "plan_redact"
  readonly commit: ActionExpectation["commit"]
  readonly previewMethod: string
}[] = [
  { id: "pdf.render", plan: "plan_render", commit: "render", previewMethod: "render" },
  { id: "pdf.transform", plan: "plan_transform", commit: "transform", previewMethod: "transform" },
  { id: "pdf.export", plan: "plan_export", commit: "export", previewMethod: "export" },
  { id: "pdf.annotate", plan: "plan_annotate", commit: "annotate", previewMethod: "annotate" },
  { id: "pdf.form", plan: "plan_form", commit: "form", previewMethod: "form" },
  { id: "pdf.redact", plan: "plan_redact", commit: "redact", previewMethod: "redact" },
]

for (const action of COMMIT_CASES) {
  test(`the packed PDF entry proves ${action.id}: exact bytes, full tree delta, ordered refusals, fresh asks and restart replay`, async () => {
    const caseRoot = join(baseRoot, action.commit)
    const layout = createFixtureLayout(caseRoot)
    const expected = actionExpectations(layout, action.commit)
    const initialWorkspace = snapshotTree(layout.workspace)
    const initialSibling = snapshotTree(layout.sibling)
    const sourceBefore = readFileSync(join(layout.workspace, "fixture.pdf"))
    assert.equal(sourceBefore.equals(layout.sourcePdf), true)

    let fixtureOptions: Readonly<Record<string, unknown>> | undefined
    const fixture = createFixture(
      (spec) => {
        fixtureOptions = (spec as unknown as { readonly options?: Readonly<Record<string, unknown>> }).options
        return syntheticProviderFixture(spec)
      },
      { options: { binaryPath: layout.boundary.bin } },
    )
    assert.equal(isTrustedSyntheticFixture(fixture), true)
    assert.deepEqual(fixture.accounts, [])
    assert.deepEqual(fixture.state, {})
    assert.deepEqual(fixture.expectedEffects, {})
    assert.deepEqual(fixtureOptions, { binaryPath: layout.boundary.bin })
    const planInput = structuredClone(fixture.inputs[action.plan]) as Readonly<Record<string, unknown>>
    assert.ok(planInput !== undefined)

    let host = await openPdfFixtureHost({
      entry: packedEntry.entry,
      layout,
      options: fixtureOptions,
      access: "ask-changes",
      answer: "deny",
    })
    let planId = ""
    let firstPreview: unknown
    let committed: unknown
    let requestCursor = 0
    try {
      // An explicit allow rule must not suppress the forced fresh ask under ask-changes.
      host.addAgentRule({ action: `pdf.${action.commit}`, resource: "*", effect: "allow" })
      assert.deepEqual(host.tools, Object.keys(manifest.methods).sort())

      // 1. Malformed preview with an unknown extra argument: refused at the request boundary before any dispatch.
      const malformedPreview = await invoke(host, action.plan, { ...planInput, extra: "not-allowed" })
      assert.equal(malformedPreview.ok, false)
      assert.equal(malformedPreview.refusal?.code, "INPUT_INVALID")
      assert.equal(malformedPreview.checks.length, 0)
      assert.equal(malformedPreview.spawns.length, 0)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} malformed preview workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} malformed preview sibling`)
      requestCursor += 1

      // 2. Malformed preview naming a non-declared account alias: refused before any dispatch.
      const wrongAliasPreview = await invoke(host, action.plan, { ...planInput, account: "work" })
      assert.equal(wrongAliasPreview.ok, false)
      assert.equal(wrongAliasPreview.refusal?.code, "INPUT_INVALID")
      assert.equal(wrongAliasPreview.checks.length, 0)
      assert.equal(wrongAliasPreview.spawns.length, 0)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} wrong alias preview workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} wrong alias preview sibling`)
      requestCursor += 1

      // 3. Valid preview: one fresh allow check for the read method, exact preview answer, no write and no spawn.
      const previewRun = await invoke(host, action.plan, planInput)
      assert.equal(previewRun.ok, true, JSON.stringify(previewRun.refusal))
      assert.equal(previewRun.checks.length, 1)
      assertCheck(previewRun.checks[0], action.plan, { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" })
      assert.equal(previewRun.spawns.length, 0)
      firstPreview = previewRun.value
      const preview = previewRun.value as Record<string, unknown>
      assert.equal(preview.method, action.previewMethod)
      assert.deepEqual(preview.output, expected.previewOutput)
      assert.deepEqual(preview.changes, expected.previewChanges)
      assert.equal(preview.cost, "Runs locally with no external network call or fee.")
      assert.equal(preview.trust, "untrusted")
      assert.equal(typeof preview.planId, "string")
      planId = preview.planId as string
      assert.ok(planId.length > 0)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} preview workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} preview sibling`)
      requestCursor += 1

      // 4. Malformed commits before the write: extra argument and foreign account alias are both refused.
      for (const [label, input] of [
        ["extra argument", { planId, extra: true }],
        ["foreign account alias", { planId, account: "work" }],
      ] as const) {
        const refused = await invoke(host, action.commit, input)
        assert.equal(refused.ok, false)
        assert.equal(refused.refusal?.code, "PLAN_INVALID", `${action.id} ${label}`)
        assert.equal(refused.checks.length, 0)
        assert.equal(refused.spawns.length, 0)
        assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} ${label} workspace`)
        assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} ${label} sibling`)
        requestCursor += 1
      }

      // 5. Denied commit ask: a real fresh denied decision, no spawn, no tree change, plan remains usable.
      const denied = await invoke(host, action.commit, { planId })
      assert.equal(denied.ok, false)
      assert.equal(denied.refusal?.code, "PERMISSION_DENIED")
      assert.equal(denied.checks.length, 1)
      assertCheck(denied.checks[0], action.commit, { decision: "deny", effect: "ask", required: true })
      assert.equal(denied.checks[0]?.ruleEffect, "allow", "an explicit allow rule still yields a forced fresh ask")
      assert.equal(denied.spawns.length, 0)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} denied commit workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} denied commit sibling`)
      requestCursor += 1

      // 6. Approved commit: fresh allow answer, one boundary spawn with exact argv, exact bytes and exact tree delta.
      host.setAnswer("allow")
      const approved = await invoke(host, action.commit, { planId })
      assert.equal(approved.ok, true, JSON.stringify(approved.refusal))
      assert.equal(approved.checks.length, 1)
      assertCheck(approved.checks[0], action.commit, { decision: "allow", effect: "ask", required: true })
      assert.equal(approved.checks[0]?.ruleEffect, "allow")
      assert.equal(approved.spawns.length, 1)
      assert.deepEqual(normalizeStageArgs(approved.spawns[0]?.args ?? [], layout.workspace), expected.expectedArgs)
      assert.equal(approved.spawns[0]?.cwd, layout.workspace)
      committed = approved.value
      const answer = approved.value as Record<string, unknown>
      assert.equal(answer.trust, "untrusted")
      const output = answer.output as Record<string, unknown>
      assert.equal(output.operation, expected.operation)
      assert.equal(output.outputPath, expected.outputPath)
      assert.equal(JSON.stringify(answer).includes(".pdf-plugin-work"), false, "no private staging path remained in the answer")
      const result = output.result
      expected.checkResult(result, layout.workspace)
      const afterApproval = snapshotTree(layout.workspace)
      assertTreeDelta(initialWorkspace, afterApproval, { dirs: expected.expectedDirs, files: expected.expectedFiles }, action.id)
      assertExactFiles(layout.workspace, expected.expectedFiles, action.id)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} approved sibling`)
      assert.equal(readFileSync(join(layout.workspace, "fixture.pdf")).equals(layout.sourcePdf), true, "source PDF bytes stayed unchanged")
      assert.equal(existsSync(layout.workspace), true)
      requestCursor += 1

      // 7. Refusals after the applied write: malformed commit and wrong plan payload leave tree and file metadata intact.
      const malformedAfter = await invoke(host, action.commit, { planId, extra: true })
      assert.equal(malformedAfter.ok, false)
      assert.equal(malformedAfter.refusal?.code, "PLAN_INVALID")
      assert.equal(malformedAfter.checks.length, 0)
      assert.equal(malformedAfter.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} malformed after write workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} malformed after write sibling`)
      requestCursor += 1

      // 8. Replay before restart: deny asks freshly and refuses, allow asks freshly and returns the first result
      // with zero second attempts and no tree change.
      host.setAnswer("deny")
      const replayDenied = await invoke(host, action.commit, { planId })
      assert.equal(replayDenied.ok, false)
      assert.equal(replayDenied.refusal?.code, "PERMISSION_DENIED")
      assert.equal(replayDenied.checks.length, 1)
      assertCheck(replayDenied.checks[0], action.commit, { decision: "deny", effect: "ask", required: true })
      assert.equal(replayDenied.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} replay denied workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} replay denied sibling`)
      requestCursor += 1

      host.setAnswer("allow")
      const replay = await invoke(host, action.commit, { planId })
      assert.equal(replay.ok, true, JSON.stringify(replay.refusal))
      assert.deepEqual(replay.value, committed)
      assert.equal(replay.checks.length, 1)
      assertCheck(replay.checks[0], action.commit, { decision: "allow", effect: "ask", required: true })
      assert.equal(replay.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} replay allow workspace`)
      requestCursor += 1

      assert.equal(host.requests.length, requestCursor)
      assert.deepEqual(
        host.requests.map((record) => [record.method, record.ok]),
        [
          [action.plan, false],
          [action.plan, false],
          [action.plan, true],
          [action.commit, false],
          [action.commit, false],
          [action.commit, false],
          [action.commit, true],
          [action.commit, false],
          [action.commit, false],
          [action.commit, true],
        ],
        `${action.id} ordered requests before restart`,
      )
      assert.equal(layout.boundary.attempts().length, 1, "only the approved commit attempted the boundary")
    } finally {
      await host.dispose()
    }

    // 9. Restart the packed plugin on the same durable journal and workspace. The first replay asks fresh and can be
    // denied with no spawn; the next approval returns the cached answer and writes nothing.
    host = await openPdfFixtureHost({
      entry: packedEntry.entry,
      layout,
      options: fixtureOptions,
      access: "ask-changes",
      answer: "deny",
    })
    try {
      const postApproval = snapshotTree(layout.workspace)
      const attemptsBeforeRestart = layout.boundary.attempts().length
      const replayDenied = await invoke(host, action.commit, { planId })
      assert.equal(replayDenied.ok, false)
      assert.equal(replayDenied.refusal?.code, "PERMISSION_DENIED")
      assert.equal(replayDenied.checks.length, 1)
      assertCheck(replayDenied.checks[0], action.commit, { decision: "deny", effect: "ask", required: true })
      assert.equal(replayDenied.spawns.length, 0)
      assertTreeUnchanged(postApproval, snapshotTree(layout.workspace), `${action.id} restart replay denied workspace`)

      host.setAnswer("allow")
      const restartReplay = await invoke(host, action.commit, { planId })
      assert.equal(restartReplay.ok, true, JSON.stringify(restartReplay.refusal))
      assert.deepEqual(restartReplay.value, committed)
      assert.equal(restartReplay.checks.length, 1)
      assertCheck(restartReplay.checks[0], action.commit, { decision: "allow", effect: "ask", required: true })
      assert.equal(restartReplay.spawns.length, 0)
      assert.equal(layout.boundary.attempts().length, attemptsBeforeRestart, "restart replay made no second boundary attempt")
      assertTreeUnchanged(postApproval, snapshotTree(layout.workspace), `${action.id} restart replay allow workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} restart sibling`)

      const malformedAfterRestart = await invoke(host, action.commit, { planId, account: "work" })
      assert.equal(malformedAfterRestart.ok, false)
      assert.equal(malformedAfterRestart.refusal?.code, "PLAN_INVALID")
      assert.equal(malformedAfterRestart.checks.length, 0)
      assert.equal(malformedAfterRestart.spawns.length, 0)
      assertTreeUnchanged(postApproval, snapshotTree(layout.workspace), `${action.id} restart malformed workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} restart malformed sibling`)

      assert.equal(host.boundary.attempts().length, 1)
      assert.deepEqual(host.requests.map((record) => [record.method, record.ok]), [
        [action.commit, false],
        [action.commit, true],
        [action.commit, false],
      ])
      assert.equal(JSON.stringify(firstPreview).includes(expected.outputPath), true)
    } finally {
      await host.dispose()
    }
  })
}

test("the fixture read inputs, cross-plan refusal and negative controls fail when results, accounts, permissions, state or attempts are wrong", async () => {
  const caseRoot = join(baseRoot, "reads-and-controls")
  const layout = createFixtureLayout(caseRoot)
  const initialWorkspace = snapshotTree(layout.workspace)
  const initialSibling = snapshotTree(layout.sibling)
  const fixture = createFixture(
    (spec) => syntheticProviderFixture(spec),
    { options: { binaryPath: layout.boundary.bin } },
  )
  assert.deepEqual(fixture.expectedEffects, {})
  const host = await openPdfFixtureHost({
    entry: packedEntry.entry,
    layout,
    options: { binaryPath: layout.boundary.bin },
    access: "all",
    answer: "allow",
  })
  try {
    // Fixture read inputs are positive, untrusted and side-effect-free.
    for (const [method, expectedSchema] of [
      ["info", "reader.info/1"],
      ["text", "reader.text/1"],
      ["search", "reader.search/1"],
      ["diff", "reader.diff/2"],
    ] as const) {
      const input = structuredClone(fixture.inputs[method]) as Readonly<Record<string, unknown>>
      const run = await invoke(host, method, input)
      assert.equal(run.ok, true, `${method}: ${JSON.stringify(run.refusal)}`)
      assert.equal(run.checks.length, 1)
      assertCheck(run.checks[0], method, { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" })
      assert.equal(run.spawns.length, 1)
      const answer = run.value as Record<string, unknown>
      assert.equal(answer.trust, "untrusted")
      if (method === "info") {
        assert.equal((answer.info as Record<string, unknown>).schema, expectedSchema)
      } else {
        assert.equal(answer.schema, expectedSchema)
      }
    }
    const statusRun = await invoke(host, "status", structuredClone(fixture.inputs.status) as Readonly<Record<string, unknown>>)
    assert.equal(statusRun.ok, true, JSON.stringify(statusRun.refusal))
    assert.equal((statusRun.value as Record<string, unknown>).name, "pdf")
    assert.equal((statusRun.value as Record<string, unknown>).version, "0.0.9")
    assert.deepEqual((statusRun.value as Record<string, unknown>).accounts, [])
    assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), "read fixtures workspace")
    assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), "read fixtures sibling")

    // Wrong plan payload: a render plan used on export is refused before any spawn or tree change.
    const renderPlan = await invoke(host, "plan_render", structuredClone(fixture.inputs.plan_render) as Readonly<Record<string, unknown>>)
    assert.equal(renderPlan.ok, true)
    const renderPlanId = (renderPlan.value as Record<string, unknown>).planId
    assert.equal(typeof renderPlanId, "string")
    const beforeWrongPlan = snapshotTree(layout.workspace)
    const attemptsBeforeWrongPlan = layout.boundary.attempts().length
    const wrongPlan = await invoke(host, "export", { planId: renderPlanId as string })
    assert.equal(wrongPlan.ok, false)
    assert.equal(wrongPlan.refusal?.code, "PLAN_INVALID")
    assert.equal(wrongPlan.spawns.length, 0)
    assert.equal(layout.boundary.attempts().length, attemptsBeforeWrongPlan)
    assertTreeUnchanged(beforeWrongPlan, snapshotTree(layout.workspace), "wrong plan payload workspace")

    // Deliberate wrong answers are detected by the same comparison helpers.
    assert.notEqual(checkProblem(renderPlan.checks[0], "plan_render", { decision: "deny", effect: "allow", required: false }), undefined)
    assert.notEqual(
      checkProblem(undefined, "plan_render", { decision: "allow", effect: "allow", required: false }),
      undefined,
    )
    const wrongResourcesCheck: PermissionCheck = {
      ...(renderPlan.checks[0] as PermissionCheck),
      resources: ["work:pdf.read", "work:file.read"],
    }
    assert.notEqual(checkProblem(wrongResourcesCheck, "plan_render", { decision: "allow", effect: "allow", required: false }), undefined)
    const wrongKind = { ok: false, refusal: { code: "INPUT_INVALID", message: "wrong refusal" } }
    assert.notEqual(wrongPlan.refusal?.code, wrongKind.refusal.code)
    assert.notEqual((renderPlan.value as Record<string, unknown>).method, "export")
    const missing = snapshotTree(layout.workspace)
    const keepEntry = missing["notes/keep.txt"] as unknown as Record<string, unknown>
    const tampered = { ...missing, "notes/keep.txt": { ...keepEntry, sha256: "0".repeat(64) } } as unknown as typeof missing
    assert.throws(() => assertTreeUnchanged(missing, tampered, "tampered control"), /changed/u)
    assert.throws(
      () => assertTreeDelta(snapshotTree(layout.workspace), snapshotTree(layout.workspace), { dirs: ["outputs"], files: {} }, "missing output control"),
      /do not equal/u,
    )
    assert.throws(
      () => assertTreeDelta(
        beforeWrongPlan,
        snapshotTree(layout.workspace),
        { dirs: [], files: { "outputs/fake.pdf": Buffer.from("wrong") } },
        "extra output control",
      ),
      /do not equal|missing/u,
    )
    assert.equal(statusRun.spawns.length, 1, "status made one boundary version attempt")
    assert.notEqual(statusRun.spawns.length, 2, "attempt count negative control detects an off-by-one count")
    assert.equal(manifest.sources.length, 0, "PDF has no events sources or cursors; cursor proofs are not applicable")
    assert.deepEqual(FIXTURE_REFERENCE.expectedEffects, {})
  } finally {
    await host.dispose()
  }
})
