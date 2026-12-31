import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { readOptions } from "../../src/options.ts"
import {
  buildChildEnv,
  DarklineRunner,
  ocrModelsIn,
  ocrReady,
  parseDarklineJson,
  pinnedOcrModels,
  resolveDarklineBinary,
  resolveOcrModelsDir,
} from "../../src/provider/runner.ts"
import { writeFakeDarklineScript } from "../support/handlers.ts"

const isSourceError = (code: string) => (err: unknown): boolean => err instanceof SourceError && err.code === code

/** A pinned model directory with one `inference.onnx` per model named. */
function modelsAt(root: string, ids: readonly string[]): string {
  const dir = join(root, "models")
  for (const id of ids) {
    mkdirSync(join(dir, id), { recursive: true })
    writeFileSync(join(dir, id, "inference.onnx"), "onnx")
    writeFileSync(join(dir, id, "inference.yml"), "yml")
  }
  return dir
}

test("DarklineRunner executes allowlisted commands with -- separation, scrubbed env, and NDJSON parsing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-runner-"))
  const modelsDir = modelsAt(dir, ["PP-OCRv6_small_det", "PP-OCRv6_small_rec"])
  const fakeBin = writeFakeDarklineScript(dir)
  writeFileSync(join(dir, "doc.pdf"), "%PDF")
  try {
    const runner = new DarklineRunner({
      options: readOptions({ binaryPath: fakeBin, ocrModelsDir: modelsDir }),
      env: { PATH: process.env.PATH, HOME: dir, DUMMY_ENV_VAR: "must-not-reach-child" },
    })

    const st = await runner.checkStatus()
    assert.equal(st.available, true)
    assert.equal(st.version, "darkline 1.0.0-fake")
    assert.equal(st.ocr.modelsDir, modelsDir)
    assert.equal(st.ocr.variant, "fp16")
    // The required pair is installed, so OCR is ready; the pin's optional models are not, so it is not complete.
    assert.equal(st.ocr.ready, true)
    assert.equal(st.ocr.complete, false)
    assert.ok(st.ocr.models.some((model) => model.id === "PP-OCRv6_small_det" && model.present && model.group === "detection"))
    assert.ok(st.ocr.models.some((model) => model.id === "PP-OCRv6_small_rec" && model.present && model.group === "recognition"))

    const info = await runner.runJson({
      command: ["info"],
      flags: ["--sizes"],
      positionals: [join(dir, "doc.pdf")],
      cwd: dir,
    })
    assert.deepEqual(info.args, ["info", "--json", "--quiet", "--sizes", "--", join(dir, "doc.pdf")])
    assert.equal(info.envOcrModels, modelsDir)
    assert.equal(info.envLog, "")
    assert.equal(info.envDummyUnwanted, null)

    const text = await runner.runJson({
      command: ["text"],
      positionals: [join(dir, "doc.pdf")],
      cwd: dir,
    })
    assert.equal(Array.isArray(text.records), true)
    assert.equal((text.records as unknown[]).length, 2)

    await assert.rejects(() => runner.runJson({ command: ["scan"], cwd: dir }), isSourceError("PERMISSION_DENIED"))
    await assert.rejects(() => runner.runJson({ command: ["mcp"], cwd: dir }), isSourceError("PERMISSION_DENIED"))
    // Upstream's own exit statuses map to the contract's codes: 2 and 4 are INPUT_INVALID, 5 is PERMISSION_DENIED.
    writeFileSync(join(dir, "invalid.pdf"), "%PDF")
    writeFileSync(join(dir, "encrypted.pdf"), "%PDF")
    await assert.rejects(
      () => runner.runJson({ command: ["info"], positionals: [join(dir, "invalid.pdf")], cwd: dir }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => runner.runJson({ command: ["info"], positionals: [join(dir, "encrypted.pdf")], cwd: dir }),
      isSourceError("PERMISSION_DENIED"),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the runner's allowlist refuses a flag the pinned command does not take", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-runner-flags-"))
  const fakeBin = writeFakeDarklineScript(dir)
  try {
    const runner = new DarklineRunner({ options: readOptions({ binaryPath: fakeBin }) })
    const rejected: readonly [readonly string[], string][] = [
      [["render"], "--out-dir=out"],
      [["render"], "--contact-sheet"],
      [["text"], "--markdown"],
      [["export"], "--format=markdown"],
      [["export"], "--images-mode=embed"],
      [["redact"], "--match=secret"],
      [["redact"], "--kind=email"],
      [["redact"], "--rect=1,2,3,4"],
      [["find"], "--kind=email"],
      [["find"], "--ocr=auto"],
      [["search"], "--password-file=/etc/shadow"],
      [["form", "fill"], "--flatten"],
      [["annotate", "add"], "--kind=note"],
      [["link", "add"], "--url=https://x"],
      [["metadata", "set"], "--action=set"],
      [["signatures"], "--eutl-refresh"],
      [["signatures"], "--trust-root=roots.pem"],
      [["images"], "--extract=images"],
      [["takeoff"], "--output=rows.csv"],
      [["edit-table"], "--in-place"],
      [["edit-table"], "--delete"],
      [["replace-pages"], "--append-unmatched"],
      [["overlay"], "--password-old-file=secret"],
    ]
    for (const [command, flag] of rejected) {
      await assert.rejects(
        () => runner.runJson({ command, flags: [flag], cwd: dir }),
        isSourceError("INPUT_INVALID"),
        `${command.join(" ")} must refuse ${flag}`,
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the binary resolution is host-neutral: option, environment, PATH, then conventional locations", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-runner-path-"))
  try {
    const onPath = join(dir, "darkline")
    writeFileSync(onPath, "#!/bin/sh\nexit 0\n")
    chmodSync(onPath, 0o755)

    // The option wins over everything.
    assert.equal(resolveDarklineBinary({ binaryPath: onPath }, { PATH: "" }), onPath)
    // Then PDF_DARKLINE_BIN, then DARKLINE_BIN.
    assert.equal(resolveDarklineBinary({}, { PDF_DARKLINE_BIN: onPath, PATH: "" }), onPath)
    assert.equal(resolveDarklineBinary({}, { DARKLINE_BIN: onPath, PATH: "" }), onPath)
    // Then the machine's own PATH.
    assert.equal(resolveDarklineBinary({}, { PATH: dir }), onPath)
    // Nothing found is undefined, never a guessed vendor prefix.
    assert.equal(resolveDarklineBinary({}, { PATH: join(dir, "nowhere") }), undefined)
    // No candidate is a vendor-specific absolute path.
    const source = String(resolveDarklineBinary)
    assert.equal(source.includes("/opt/metal"), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the OCR model directory follows READER_OCR_MODELS and the XDG cache, with no vendor prefix", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-runner-ocr-"))
  try {
    const cache = join(root, "cache")
    const models = modelsAt(join(root, "pinned"), ["PP-OCRv6_small_det"])
    // READER_OCR_MODELS is what upstream itself reads.
    assert.equal(resolveOcrModelsDir({}, { READER_OCR_MODELS: models, HOME: root }), models)
    // The XDG cache is the machine's own fallback, honouring XDG_CACHE_HOME.
    mkdirSync(join(cache, "reader-ocr", "models"), { recursive: true })
    assert.equal(resolveOcrModelsDir({}, { HOME: root, XDG_CACHE_HOME: cache }), join(cache, "reader-ocr", "models"))
    // An option beats both.
    assert.equal(resolveOcrModelsDir({ ocrModelsDir: models }, { READER_OCR_MODELS: join(root, "nope"), HOME: root }), models)
    // A directory beside the binary is upstream's own installer convention.
    const binDir = join(root, "bin")
    mkdirSync(join(binDir, "ocr-models", "PP-OCRv6_small_det"), { recursive: true })
    writeFileSync(join(binDir, "darkline"), "x")
    assert.equal(resolveOcrModelsDir({}, { HOME: root }, join(binDir, "darkline")), join(binDir, "ocr-models"))
    // Nothing found is undefined.
    assert.equal(resolveOcrModelsDir({}, { HOME: join(root, "empty") }), undefined)
    assert.equal(String(resolveOcrModelsDir).includes("/opt/metal"), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("OCR model status names every pinned model and whether its inference.onnx is there", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-runner-models-"))
  try {
    const pin = pinnedOcrModels()
    assert.equal(pin.variant, "fp16")
    assert.ok(pin.models.includes("PP-OCRv6_small_det"))
    assert.ok(pin.models.includes("PP-OCRv6_small_rec"))

    // The required pair only: upstream's own test says OCR can run, and the pin is not complete.
    const partial = modelsAt(root, ["PP-OCRv6_small_det", "PP-OCRv6_small_rec"])
    const pair = ocrModelsIn(partial, ["PP-OCRv6_small_det", "PP-OCRv6_small_rec"])
    assert.deepEqual(pair, [
      { id: "PP-OCRv6_small_det", present: true, group: "detection" },
      { id: "PP-OCRv6_small_rec", present: true, group: "recognition" },
    ])
    assert.equal(ocrReady(pair), true)
    assert.equal(pair.every((model) => model.present), true)

    // Detection alone cannot recognise, so OCR is not ready.
    const detectionOnly = modelsAt(join(root, "det"), ["PP-OCRv6_small_det"])
    const half = ocrModelsIn(detectionOnly, ["PP-OCRv6_small_det", "PP-OCRv6_small_rec"])
    assert.equal(ocrReady(half), false)

    // An optional model present makes the set complete, and never decides readiness.
    const full = modelsAt(join(root, "full"), ["PP-OCRv6_small_det", "PP-OCRv6_small_rec", "arabic_PP-OCRv5_mobile_rec"])
    const complete = ocrModelsIn(full, ["PP-OCRv6_small_det", "PP-OCRv6_small_rec", "arabic_PP-OCRv5_mobile_rec"])
    assert.equal(ocrReady(complete), true)
    assert.deepEqual(complete.map((model) => model.group), ["detection", "recognition", "optional"])

    // No directory at all reports every model absent, and nothing is ready.
    assert.equal(ocrModelsIn(undefined, ["PP-OCRv6_small_det"]).every((model) => !model.present), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("the child environment keeps only the variables a run needs and sets the OCR models path", () => {
  const env = buildChildEnv({ PATH: "/usr/bin", HOME: "/home/x", SECRET_TOKEN: "leak", XDG_CACHE_HOME: "/c" }, "/models")
  assert.equal(env.PATH, "/usr/bin")
  assert.equal(env.HOME, "/home/x")
  assert.equal(env.XDG_CACHE_HOME, "/c")
  assert.equal(env.READER_OCR_MODELS, "/models")
  assert.equal(env.READER_LOG, "")
  assert.equal(env.SECRET_TOKEN, undefined)
})

test("parseDarklineJson handles one object and strict stream NDJSON, and rejects empty, scalar, array and malformed output", () => {
  assert.deepEqual(parseDarklineJson('{"ok":true}\n'), { ok: true })
  assert.deepEqual(parseDarklineJson('{"p":1}\n{"p":2}\n', { stream: true }), { records: [{ p: 1 }, { p: 2 }] })
  for (const bad of ["", "{}", '"text"', "123", "null", "[]", "{bad-json", '{"p":1}\n{"p":2}\n', '{"p":1}\n2\n', '{"p":1}\n{}\n', '{"p":1}\n[2]\n']) {
    assert.throws(() => parseDarklineJson(bad), isSourceError("UNAVAILABLE"), bad)
  }
  assert.throws(() => parseDarklineJson('{"p":1}\n\n{"p":2}\n', { stream: true }), isSourceError("UNAVAILABLE"))
  assert.deepEqual(parseDarklineJson("", { allowEmpty: true }), {})
  assert.deepEqual(parseDarklineJson("", { allowEmpty: true, stream: true }), { records: [] })
  assert.deepEqual(parseDarklineJson("{}", { allowEmptyObject: true }), {})
})

test("runJson validates command schemas and stream shapes while grep keeps a uniform no-match envelope", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-runner-answer-shape-"))
  try {
    const bin = writeFakeDarklineScript(dir)
    const doc = join(dir, "doc.pdf")
    writeFileSync(doc, "%PDF")
    const withOutput = (stdout: string) =>
      new DarklineRunner({
        options: readOptions({ binaryPath: bin }),
        exec: async () => ({ stdout, stderr: "" }),
      })
    for (const stdout of [
      "{}\n",
      '"text"\n',
      "123\n",
      '{"schema":"reader.info/1"}\n{"x":1}\n',
      '{"schema":"reader.info/1"}\n2\n',
      '{"schema":""}\n',
      '{"schema":"reader.info/2"}\n',
      '{"not_schema":"reader.info/1"}\n',
    ]) {
      await assert.rejects(
        () => withOutput(stdout).runJson({ command: ["info"], positionals: [doc], cwd: dir }),
        isSourceError("UNAVAILABLE"),
        stdout,
      )
    }
    for (const stdout of [
      '{"schema":"reader.hidden/1","page":0,"lines":[]}',
      '{"schema":"reader.hidden/1","page":1,"lines":null}',
      '{"schema":"reader.hidden/1","page":1,"lines":[]}\n{"schema":"reader.text/1","page":2,"text":"wrong"}',
    ]) {
      await assert.rejects(() => withOutput(stdout).runJson({ command: ["hidden"], positionals: [doc], cwd: dir }), isSourceError("UNAVAILABLE"))
    }
    const text = await withOutput('{"schema":"reader.text/1","page":1,"text":"hello"}\n').runJson({
      command: ["text"],
      positionals: [doc],
      cwd: dir,
    })
    assert.deepEqual(text, { schema: "reader.text/1", records: [{ schema: "reader.text/1", page: 1, text: "hello" }] })
    const many = await withOutput('{"schema":"reader.grep/1","file":"a","page":1,"line":1,"text":"x"}\n{"schema":"reader.grep/1","file":"b","page":2,"line":1,"text":"x"}\n').runJson({
      command: ["grep"],
      positionals: ["x", doc],
      cwd: dir,
    })
    assert.equal((many.records as unknown[]).length, 2)
    const counted = await withOutput('{"schema":"reader.grep/1","file":"a","count":2}\n').runJson({
      command: ["grep"],
      positionals: ["x", doc],
      cwd: dir,
    })
    assert.equal((counted.records as Array<{ count?: number }>)[0]?.count, 2)
    await assert.rejects(
      () => withOutput('{"schema":"reader.text/1"}\n').runJson({ command: ["text"], positionals: [doc], cwd: dir }),
      isSourceError("UNAVAILABLE"),
    )
    await assert.rejects(
      () => withOutput('{"schema":"reader.text/1"}\n{"schema":"reader.words/1"}\n').runJson({ command: ["text"], positionals: [doc], cwd: dir }),
      isSourceError("UNAVAILABLE"),
    )
    const grepEmpty = new DarklineRunner({
      options: readOptions({ binaryPath: bin }),
      exec: async () => {
        throw Object.assign(new Error("exited 1"), { code: 1, stdout: "", stderr: "" })
      },
    })
    const empty = await grepEmpty.runJson({ command: ["grep"], flags: [], positionals: ["x", doc], acceptExit: [1], cwd: dir })
    assert.deepEqual(empty, { schema: "reader.grep/1", records: [] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("upstream reader.error/1 fields map safely without exposing argv or unconfined files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-runner-errors-"))
  try {
    const bin = writeFakeDarklineScript(dir)
    const doc = join(dir, "doc.pdf")
    writeFileSync(doc, "%PDF")
    const failing = (stderr: string, code = 6, message = "secret-argv /etc/passwd --text=SECRET") =>
      new DarklineRunner({
        options: readOptions({ binaryPath: bin }),
        exec: async () => {
          throw Object.assign(new Error(`Command failed: darkline --text=SECRET ${message}`), { code, stdout: "", stderr })
        },
      })
    const errorDoc = (code: string, message: string, extra = {}) =>
      `${JSON.stringify({ schema: "reader.error/1", error: { code, message, ...extra } })}\n`
    const incomplete = await failing(errorDoc("redaction_incomplete", "after redaction, 2 characters remain", { hint: "--allow-incomplete writes the result anyway", file: join(dir, "doc.pdf") }), 6)
      .runJson({ command: ["redact"], positionals: [doc], cwd: dir })
      .then(() => undefined, (error: unknown) => error)
    assert.ok(incomplete instanceof SourceError)
    assert.equal(incomplete.code, "UNAVAILABLE")
    assert.match(incomplete.what, /redaction_incomplete/)
    assert.match(incomplete.what, /doc\.pdf/)
    assert.match(incomplete.next, /allow-incomplete/)
    assert.equal(incomplete.message.includes("Command failed"), false)
    assert.equal(incomplete.message.includes("/etc/passwd"), false)
    const io = await failing(errorDoc("io", "cannot read input", { file: "/outside/secret.pdf" }), 3)
      .runJson({ command: ["info"], positionals: [doc], cwd: dir })
      .then(() => undefined, (error: unknown) => error)
    assert.ok(io instanceof SourceError)
    assert.equal(io.code, "UNAVAILABLE")
    assert.equal(io.message.includes("/outside/secret.pdf"), false)
    const invalid = await failing(errorDoc("invalid_pdf", "not a PDF", { hint: "check the file" }), 4)
      .runJson({ command: ["info"], positionals: [doc], cwd: dir })
      .then(() => undefined, (error: unknown) => error)
    assert.ok(invalid instanceof SourceError)
    assert.equal(invalid.code, "INPUT_INVALID")
    assert.match(invalid.next, /check the file/)
    const huge = await failing(errorDoc("output_too_large", "stdout was too large"), 6)
      .runJson({ command: ["info"], positionals: [doc], cwd: dir })
      .then(() => undefined, (error: unknown) => error)
    assert.ok(huge instanceof SourceError)
    assert.equal(huge.code, "TOO_LARGE")
    const plain = await failing("Command failed: darkline --text=SECRET /etc/passwd", 6)
      .runJson({ command: ["info"], positionals: [doc], cwd: dir })
      .then(() => undefined, (error: unknown) => error)
    assert.ok(plain instanceof SourceError)
    assert.equal(plain.message.includes("Command failed"), false)
    assert.equal(plain.message.includes("/etc/passwd"), false)
    assert.equal(plain.message.includes("SECRET"), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the runner enforces its stdout byte ceiling and timeout with contract refusals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-runner-bounds-"))
  try {
    const doc = join(dir, "doc.pdf")
    writeFileSync(doc, "%PDF")

    const big = join(dir, "darkline-big")
    writeFileSync(big, `#!${process.execPath}\nprocess.stdout.write("x".repeat(70000))\n`)
    chmodSync(big, 0o755)
    const bounded = new DarklineRunner({ options: readOptions({ binaryPath: big, maxOutputBytes: 65_536 }) })
    await assert.rejects(
      () => bounded.runJson({ command: ["info"], positionals: [doc], cwd: dir }),
      isSourceError("TOO_LARGE"),
    )

    const slow = join(dir, "darkline-slow")
    writeFileSync(slow, `#!${process.execPath}\nsetTimeout(() => process.exit(0), 5000)\n`)
    chmodSync(slow, 0o755)
    const timed = new DarklineRunner({ options: readOptions({ binaryPath: slow, timeoutMs: 1_000 }) })
    await assert.rejects(
      () => timed.runJson({ command: ["info"], positionals: [doc], cwd: dir }),
      (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE" && /timed out/.test(error.message),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
