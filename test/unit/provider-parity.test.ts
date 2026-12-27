/**
 * CLI parity and argument-position tests against the pinned upstream clap definitions
 * (`anomalyco/darkline@9709f6dc7c790b9cce61b83821996efe228cff5f`, `apps/cli/src/cmd/`).
 *
 * Every test drives the real provider through the real `execFile` runner into the strict fake binary, so the assertions
 * are about the command line the upstream CLI would actually accept, not about a string the plugin happens to build.
 * The security tests are written so that reverting the fix breaks them: they prove the confined file is the FIRST
 * positional of `search` and `find`, and that an outside path cannot ride in on the query.
 */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { readOptions } from "../../src/options.ts"
import { createDarklineProvider } from "../../src/provider/darkline.ts"
import { DarklineRunner } from "../../src/provider/runner.ts"
import type { Workspace } from "../../src/confine.ts"
import { createTempWorkspace, run, runtimeFor, writeFakeDarklineScript } from "../support/handlers.ts"

/** A workspace with the strict fake binary, and a provider driving it. */
function harness(): {
  readonly dir: string
  readonly outside: string
  readonly workspace: Workspace
  readonly provider: ReturnType<typeof createDarklineProvider>
  readonly cleanup: () => void
} {
  const ws = createTempWorkspace("pdf-parity-")
  const outside = mkdtempSync(join(tmpdir(), "pdf-parity-outside-"))
  writeFileSync(join(outside, "secret.pdf"), "%PDF-1.7\n9 0 obj<<>>endobj\n")
  const bin = writeFakeDarklineScript(ws.dir, { writeOutputs: true })
  const runner = new DarklineRunner({ options: readOptions({ binaryPath: bin }) })
  return {
    dir: ws.dir,
    outside,
    workspace: { directory: ws.dir },
    provider: createDarklineProvider(runner),
    cleanup: () => {
      ws.cleanup()
      rmSync(outside, { recursive: true, force: true })
    },
  }
}

/** The fake binary's answer, with the command line it accepted. */
interface Answer {
  readonly command: string
  readonly flags: readonly string[]
  readonly positionals: readonly string[]
}

const isSourceError = (code: string) => (err: unknown): boolean => err instanceof SourceError && err.code === code

test("search places the confined file first and the query second, as upstream `search FILE QUERY`", async () => {
  const h = harness()
  try {
    const answer = (await h.provider.search(h.workspace, { mode: "search", files: ["sample.pdf"], query: "revenue" })) as unknown as Answer
    assert.equal(answer.command, "search")
    assert.deepEqual(answer.positionals, [join(h.dir, "sample.pdf"), "revenue"])
    // The file is the first positional and it is inside the workspace; the query is second and is not a path.
    assert.equal(answer.positionals[0], join(h.dir, "sample.pdf"))
    assert.equal(answer.positionals[1], "revenue")
  } finally {
    h.cleanup()
  }
})

test("find places the confined file first, and a pattern kind replaces the query positional", async () => {
  const h = harness()
  try {
    const withQuery = (await h.provider.search(h.workspace, { mode: "find", files: ["sample.pdf"], query: "iban" })) as unknown as Answer
    assert.equal(withQuery.command, "find")
    assert.deepEqual(withQuery.positionals, [join(h.dir, "sample.pdf"), "iban"])

    const withPattern = (await h.provider.search(h.workspace, { mode: "find", files: ["sample.pdf"], pattern: "email" })) as unknown as Answer
    assert.equal(withPattern.command, "find")
    assert.deepEqual(withPattern.positionals, [join(h.dir, "sample.pdf")])
    assert.ok(withPattern.flags.includes("--pattern"))
    // Upstream refuses `--pattern` with the query positional, so exactly one is passed.
    assert.equal(withPattern.flags.includes("--kind"), false)
  } finally {
    h.cleanup()
  }
})

test("a query can never open a file outside the workspace", async () => {
  const h = harness()
  try {
    // A query naming an outside path is passed as the second positional, after a confined file, so the outside path is
    // searched for as text and never opened. The fake binary refuses to start if the first positional is not a file, so
    // this would fail loudly if the order were reversed.
    const answer = (await h.provider.search(h.workspace, {
      mode: "search",
      files: ["sample.pdf"],
      query: join(h.outside, "secret.pdf"),
    })) as unknown as Answer
    assert.equal(answer.positionals[0], join(h.dir, "sample.pdf"))
    assert.equal(answer.positionals[1], join(h.outside, "secret.pdf"))

    // A query that is only standard input, or only a flag, is refused before any child process starts.
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "search", files: ["sample.pdf"], query: "-" }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "search", files: ["sample.pdf"], query: "--output=/etc/passwd" }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "find", files: ["sample.pdf"], query: "-" }),
      isSourceError("INPUT_INVALID"),
    )
    // The file itself cannot be outside the workspace, whichever mode is asked for.
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "search", files: [join(h.outside, "secret.pdf")], query: "x" }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "find", files: ["../secret.pdf"], pattern: "email" }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "grep", files: [join(h.outside, "secret.pdf")], query: "x" }),
      isSourceError("INPUT_INVALID"),
    )
  } finally {
    h.cleanup()
  }
})

test("grep searches by regex by default and takes -F for literal text, with the pattern first", async () => {
  const h = harness()
  try {
    const regex = (await h.provider.search(h.workspace, { mode: "grep", files: ["sample.pdf"], query: "rev.*ue" })) as unknown as { schema: string; records: Answer[] }
    assert.equal(regex.schema, "reader.grep/1")
    assert.equal(regex.records.length, 1)
    assert.equal(regex.records[0]?.command, "grep")
    assert.deepEqual(regex.records[0]?.positionals, ["rev.*ue", join(h.dir, "sample.pdf")])
    assert.equal(regex.records[0]?.flags.includes("--fixed-strings"), false)

    const literal = (await h.provider.search(h.workspace, { mode: "grep", files: ["sample.pdf"], query: "rev.*ue", regex: false })) as unknown as { records: Answer[] }
    assert.ok(literal.records[0]?.flags.includes("--fixed-strings"))

    // `grep` and `find` have no OCR flag upstream, so a mode that cannot use it refuses it rather than dropping it.
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "grep", files: ["sample.pdf"], query: "x", ocr: "auto" }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "find", files: ["sample.pdf"], query: "x", ocr: "force" }),
      isSourceError("INPUT_INVALID"),
    )
    // `--pattern`, `--detail` and `--max` belong to `find`.
    await assert.rejects(
      () => h.provider.search(h.workspace, { mode: "search", files: ["sample.pdf"], query: "x", pattern: "email" }),
      isSourceError("INPUT_INVALID"),
    )
  } finally {
    h.cleanup()
  }
})

test("grep's exit status 1 (no match) uses the same reader.grep/1 envelope as ordinary matches", async () => {
  const h = harness()
  try {
    // The fake binary exits 1, exactly as upstream `grep` does when nothing matched.
    const answer = await h.provider.search(h.workspace, { mode: "grep", files: ["sample.pdf"], query: "NO_MATCH_SENTINEL" })
    assert.deepEqual(answer, { schema: "reader.grep/1", records: [] })
  } finally {
    h.cleanup()
  }
})

test("render writes with -o and --sheet, never --out-dir or --contact-sheet", async () => {
  const h = harness()
  try {
    const answer = (await h.provider.render(h.workspace, {
      file: "sample.pdf",
      output: "outputs/pdf/page-{page}.png",
      sheet: "outputs/pdf/sheet.png",
      format: "png",
    })) as unknown as Answer
    assert.equal(answer.command, "render")
    assert.deepEqual(answer.positionals, [join(h.dir, "sample.pdf")])
    assert.ok(answer.flags.includes("-o"))
    assert.ok(answer.flags.includes("--sheet"))
    for (const wrong of ["--out-dir", "--contact-sheet"]) assert.equal(answer.flags.includes(wrong), false)
  } finally {
    h.cleanup()
  }
})

test("text asks for Markdown without --json, labels it with a plugin schema, and streams structured records", async () => {
  const h = harness()
  try {
    const markdown = (await h.provider.text(h.workspace, { file: "sample.pdf", format: "markdown" })) as {
      format: string
      text: string
      file: string
      schema: string
    }
    // The answer is the Markdown upstream wrote with HTML page comments, never reader.text/1.
    assert.equal(markdown.format, "markdown")
    assert.equal(markdown.schema, "pdf.markdown/1")
    assert.match(markdown.text, /^<!-- page 1 -->/)
    assert.match(markdown.text, /<!-- page 2 -->/)
    assert.match(markdown.text, /Page 2 text/)
    assert.equal(markdown.file, join(h.dir, "sample.pdf"))

    // A structured format still asks for JSON and answers one uniform envelope with stream records.
    const plain = (await h.provider.text(h.workspace, { file: "sample.pdf" })) as unknown as { schema: string; records: unknown[] }
    assert.equal(plain.schema, "reader.text/1")
    assert.equal(plain.records.length, 2)

    const words = JSON.stringify(await h.provider.text(h.workspace, { file: "sample.pdf", format: "words" }))
    assert.match(words, /"schema":"reader.words\/1"/)
    assert.match(words, /"command":"words"/)
  } finally {
    h.cleanup()
  }
})

test("a run that asks for Markdown passes no --json, and one that asks for structure does", async () => {
  const h = harness()
  try {
    // The runner decides the argument list, so the test reads what it was handed.
    const seen: string[][] = []
    const runner = new DarklineRunner({
      options: readOptions({ binaryPath: writeFakeDarklineScript(h.dir) }),
      exec: async (_file, args) => {
        seen.push([...args])
        return args.includes("--json")
          ? { stdout: '{"schema":"reader.text/1","page":1,"text":"Page 1 text"}\n', stderr: "" }
          : { stdout: "# Markdown\n", stderr: "" }
      },
    })
    const provider = createDarklineProvider(runner)
    await provider.text(h.workspace, { file: "sample.pdf", format: "markdown" })
    const markdownArgs = seen[0] ?? []
    assert.equal(markdownArgs.includes("--json"), false, `a Markdown run passed --json: ${markdownArgs.join(" ")}`)
    assert.ok(markdownArgs.includes("--format=markdown"))
    assert.ok(markdownArgs.includes("--quiet"))

    await provider.text(h.workspace, { file: "sample.pdf" })
    const plainArgs = seen[1] ?? []
    assert.ok(plainArgs.includes("--json"), `a structured run did not pass --json: ${plainArgs.join(" ")}`)
  } finally {
    h.cleanup()
  }
})

test("export takes --to md|txt|docx|xlsx and --images none|dir", async () => {
  const h = harness()
  try {
    for (const to of ["md", "txt", "docx", "xlsx"] as const) {
      const answer = (await h.provider.exportPdf(h.workspace, {
        file: "sample.pdf",
        to,
        outPath: `outputs/sample.${to}`,
        images: "dir",
      })) as unknown as Answer
      assert.equal(answer.command, "export")
      assert.ok(answer.flags.includes("--to"))
      assert.ok(answer.flags.includes("--images"))
      assert.equal(answer.flags.includes("--format"), false)
    }
  } finally {
    h.cleanup()
  }
})

test("form fill runs with --no-scripts so a document's own JavaScript never runs", async () => {
  const h = harness()
  try {
    const fill = (await h.provider.form(h.workspace, {
      op: "fill",
      file: "sample.pdf",
      outPath: "outputs/filled.pdf",
      fields: { name: "Ada" },
    })) as unknown as Answer
    assert.equal(fill.command, "form fill")
    assert.ok(fill.flags.includes("--no-scripts"))
    assert.ok(fill.flags.includes("--set"))

    const flatten = (await h.provider.form(h.workspace, { op: "flatten", file: "sample.pdf", outPath: "outputs/flat.pdf" })) as unknown as Answer
    assert.equal(flatten.command, "form flatten")
    assert.equal(flatten.flags.includes("--flatten"), false)
  } finally {
    h.cleanup()
  }
})

test("redact passes --text, --pattern, --regex REGEX and --area PAGE:x,y,w,h, never --match --kind --rect", async () => {
  const h = harness()
  try {
    const answer = (await h.provider.redact(h.workspace, {
      file: "sample.pdf",
      outPath: "outputs/redacted.pdf",
      text: ["Ada Lovelace"],
      pattern: ["email", "card"],
      regex: ["\\d{3}-\\d{2}-\\d{4}"],
      area: ["1:72,96,200,20"],
    })) as unknown as Answer
    assert.equal(answer.command, "redact")
    assert.ok(answer.flags.includes("--text"))
    assert.ok(answer.flags.includes("--pattern"))
    assert.ok(answer.flags.includes("--regex"))
    assert.ok(answer.flags.includes("--area"))
    for (const wrong of ["--match", "--kind", "--rect"]) assert.equal(answer.flags.includes(wrong), false)

    await assert.rejects(
      () => h.provider.redact(h.workspace, { file: "sample.pdf", outPath: "outputs/r.pdf" }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => h.provider.redact(h.workspace, { file: "sample.pdf", outPath: "outputs/r.pdf", area: ["1:72,96"] }),
      isSourceError("INPUT_INVALID"),
    )
    // Upstream takes one page per area, so a page range is refused here rather than by the CLI.
    await assert.rejects(
      () => h.provider.redact(h.workspace, { file: "sample.pdf", outPath: "outputs/r.pdf", area: ["1-3:72,96,200,20"] }),
      isSourceError("INPUT_INVALID"),
    )
    const last = (await h.provider.redact(h.workspace, {
      file: "sample.pdf",
      outPath: "outputs/r.pdf",
      area: ["last:72,96,200,20"],
    })) as unknown as Answer
    assert.ok(last.flags.includes("--area"))
  } finally {
    h.cleanup()
  }
})

test("annotate, link and metadata take their real upstream subcommand verbs and flags", async () => {
  const h = harness()
  try {
    const annotate = (await h.provider.annotate(h.workspace, {
      op: "annotate",
      file: "sample.pdf",
      outPath: "outputs/annotated.pdf",
      page: 1,
      type: "highlight",
      box: "72,96,200,20",
    })) as unknown as Answer
    assert.equal(annotate.command, "annotate add")
    assert.ok(annotate.flags.includes("--type"))
    assert.ok(annotate.flags.includes("--box"))

    const link = (await h.provider.annotate(h.workspace, {
      op: "link",
      file: "sample.pdf",
      outPath: "outputs/linked.pdf",
      page: 2,
      box: "10,20,100,12",
      uri: "https://example.org",
    })) as unknown as Answer
    assert.equal(link.command, "link add")
    assert.ok(link.flags.includes("--uri"))

    const metadata = (await h.provider.annotate(h.workspace, {
      op: "metadata",
      file: "sample.pdf",
      outPath: "outputs/meta.pdf",
      title: "Quarterly",
    })) as unknown as Answer
    assert.equal(metadata.command, "metadata set")

    const bates = (await h.provider.annotate(h.workspace, {
      op: "number",
      file: "sample.pdf",
      outPath: "outputs/numbered.pdf",
      bates: "ACME-",
      start: 5,
    })) as unknown as Answer
    assert.equal(bates.command, "number")
    assert.ok(bates.flags.includes("--bates"))
    assert.ok(bates.flags.includes("--start"))
  } finally {
    h.cleanup()
  }
})

test("transform uses --size for resize, --quality 1-100 with --images, and --check never with -o", async () => {
  const h = harness()
  try {
    const resize = (await h.provider.transform(h.workspace, {
      op: "resize",
      files: ["sample.pdf"],
      outPath: "outputs/a4.pdf",
      size: "a4",
    })) as unknown as Answer
    assert.equal(resize.command, "resize")
    assert.ok(resize.flags.includes("--size"))
    assert.equal(resize.flags.includes("--paper"), false)

    const compress = (await h.provider.transform(h.workspace, {
      op: "compress",
      files: ["sample.pdf"],
      outPath: "outputs/small.pdf",
      quality: 70,
      images: true,
    })) as unknown as Answer
    assert.ok(compress.flags.includes("--quality"))
    assert.ok(compress.flags.includes("--images"))

    // A quality without images is refused before anything runs, because upstream rejects that combination.
    await assert.rejects(
      () => h.provider.transform(h.workspace, { op: "compress", files: ["sample.pdf"], outPath: "outputs/small.pdf", quality: 70 }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => h.provider.transform(h.workspace, { op: "compress", files: ["sample.pdf"], outPath: "outputs/small.pdf", quality: 200, images: true }),
      isSourceError("INPUT_INVALID"),
    )

    // `repair --check` reports without writing and refuses a contradictory outPath.
    await assert.rejects(
      () => h.provider.transform(h.workspace, {
        op: "repair",
        files: ["sample.pdf"],
        outPath: "outputs/repaired.pdf",
        checkOnly: true,
      }),
      isSourceError("INPUT_INVALID"),
    )
    const check = (await h.provider.transform(h.workspace, {
      op: "repair",
      files: ["sample.pdf"],
      checkOnly: true,
    })) as unknown as Answer
    assert.equal(check.command, "repair")
    assert.ok(check.flags.includes("--check"))
    assert.equal(check.flags.includes("-o"), false)
  } finally {
    h.cleanup()
  }
})

test("split writes its parts from the {stem}-{n} template and refuses a template with no {n}", async () => {
  const h = harness()
  try {
    const answer = (await h.provider.transform(h.workspace, {
      op: "split",
      files: ["sample.pdf"],
      outPath: "outputs/{stem}-{n}.pdf",
    })) as unknown as Answer
    assert.equal(answer.command, "split")
    assert.ok(answer.flags.includes("-o"))

    await assert.rejects(
      () => h.provider.transform(h.workspace, { op: "split", files: ["sample.pdf"], outPath: "outputs/all.pdf" }),
      isSourceError("INPUT_INVALID"),
    )
  } finally {
    h.cleanup()
  }
})

test("the runner's allowlist refuses an option upstream does not have, and refuses scan outright", async () => {
  const h = harness()
  try {
    const bin = writeFakeDarklineScript(h.dir)
    const runner = new DarklineRunner({ options: readOptions({ binaryPath: bin }) })
    await assert.rejects(
      () => runner.runJson({ command: ["scan"], cwd: h.dir }),
      isSourceError("PERMISSION_DENIED"),
    )
    await assert.rejects(
      () => runner.runJson({ command: ["render"], flags: ["--out-dir=x"], cwd: h.dir }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => runner.runJson({ command: ["redact"], flags: ["--match=secret"], cwd: h.dir }),
      isSourceError("INPUT_INVALID"),
    )
    await assert.rejects(
      () => runner.runJson({ command: ["form"], cwd: h.dir }),
      isSourceError("PERMISSION_DENIED"),
    )
  } finally {
    h.cleanup()
  }
})

test("no password flag, no network command and no stdin path can reach a child process", async () => {
  const h = harness()
  try {
    // The runner's allowlist has no password option on any command, and no `scan` or `mcp` command at all.
    const source = readFileSync(new URL("../../src/provider/runner.ts", import.meta.url), "utf8")
    for (const forbidden of ["--password-file", "--password-stdin", '"scan"', '"mcp"', '"submit"']) {
      assert.equal(source.includes(`  ${forbidden}`), false, `the runner allowlist carries ${forbidden}`)
    }
    // A confined path is absolute, so the provider never depends on the child's working directory to find it.
    const answer = (await h.provider.info(h.workspace, { file: "sample.pdf" })) as unknown as { file: string }
    assert.equal(answer.file, join(h.dir, "sample.pdf"))
    mkdirSync(join(h.dir, "sub"), { recursive: true })
    await assert.rejects(
      () => h.provider.info(h.workspace, { file: "-" }),
      isSourceError("INPUT_INVALID"),
    )
  } finally {
    h.cleanup()
  }
})

test("diff, textdiff and repair --check answer their JSON when upstream exits 1, not UNAVAILABLE", async () => {
  const h = harness()
  try {
    // The fake binary decides what it found from the file names, so the documents it compares exist.
    writeFileSync(join(h.dir, "different.pdf"), "%PDF-1.7\n3 0 obj<<>>endobj\n")
    writeFileSync(join(h.dir, "damaged.pdf"), "%PDF-1.7\n4 0 obj<<>>endobj\n")

    // A difference and damage are answers, and upstream signals them with exit status 1 after printing everything.
    const diff = (await h.provider.diff(h.workspace, { left: "sample.pdf", right: "different.pdf" })) as unknown as {
      command: string
      identical: boolean
    }
    assert.equal(diff.command, "diff")
    assert.equal(diff.identical, false)

    const textdiff = (await h.provider.diff(h.workspace, {
      left: "sample.pdf",
      right: "different.pdf",
      textOnly: true,
    })) as unknown as { command: string; identical: boolean }
    assert.equal(textdiff.command, "textdiff")
    assert.equal(textdiff.identical, false)

    const repair = (await h.provider.transform(h.workspace, {
      op: "repair",
      files: ["damaged.pdf"],
      checkOnly: true,
    })) as unknown as { damaged: boolean; pages_found: number }
    assert.equal(repair.damaged, true)
    assert.equal(repair.pages_found, 3)

    // A run that found nothing exits 0, and answers the same shape.
    const same = (await h.provider.diff(h.workspace, { left: "sample.pdf", right: "other.pdf" })) as unknown as {
      identical: boolean
    }
    assert.equal(same.identical, true)
    const sound = (await h.provider.transform(h.workspace, {
      op: "repair",
      files: ["sample.pdf"],
      checkOnly: true,
    })) as unknown as { damaged: boolean }
    assert.equal(sound.damaged, false)
  } finally {
    h.cleanup()
  }
})

test("diff still refuses a failure that carries no answer", async () => {
  const h = harness()
  try {
    writeFileSync(join(h.dir, "invalid.pdf"), "%PDF")
    await assert.rejects(
      () => h.provider.diff(h.workspace, { left: "invalid.pdf", right: "sample.pdf" }),
      isSourceError("INPUT_INVALID"),
    )
  } finally {
    h.cleanup()
  }
})

test("find forwards --regex when the query is a regular expression", async () => {
  const h = harness()
  try {
    const regex = (await h.provider.search(h.workspace, {
      mode: "find",
      files: ["sample.pdf"],
      query: "inv[0-9]+",
      regex: true,
    })) as unknown as Answer
    assert.equal(regex.command, "find")
    assert.ok(regex.flags.includes("--regex"))
    assert.deepEqual(regex.positionals, [join(h.dir, "sample.pdf"), "inv[0-9]+"])

    // A literal query passes no --regex.
    const literal = (await h.provider.search(h.workspace, { mode: "find", files: ["sample.pdf"], query: "invoice" })) as unknown as Answer
    assert.equal(literal.flags.includes("--regex"), false)

    // A pattern kind takes no query, so --regex would be meaningless there.
    const pattern = (await h.provider.search(h.workspace, {
      mode: "find",
      files: ["sample.pdf"],
      pattern: "email",
      regex: true,
    })) as unknown as Answer
    assert.equal(pattern.flags.includes("--regex"), false)
  } finally {
    h.cleanup()
  }
})

test("an export refuses a figures folder that holds a link planted at a figure name", async () => {
  const h = harness()
  try {
    const escaped = mkdtempSync(join(tmpdir(), "pdf-figures-outside-"))
    try {
      // `darkline` writes `image-<object>.<ext>` with `std::fs::write(dir.join(name))`, which follows a link at one
      // of those names. A folder the person already had, holding such a link, must be refused before the run starts.
      mkdirSync(join(h.dir, "outputs", "spec_images"), { recursive: true })
      symlinkSync(join(escaped, "stolen.jpg"), join(h.dir, "outputs", "spec_images", "image-7.jpg"))
      await assert.rejects(
        () => h.provider.exportPdf(h.workspace, { file: "sample.pdf", to: "md", outPath: "outputs/spec.md" }),
        isSourceError("INPUT_INVALID"),
      )
      // Nothing was written outside the workspace, which is the harm the refusal prevents.
      assert.equal(existsSync(join(escaped, "stolen.jpg")), false)
      assert.equal(readdirSync(join(escaped)).length, 0)

      // A plain file already sitting at a figure name is refused too, so an export never replaces one.
      mkdirSync(join(h.dir, "outputs", "held_images"), { recursive: true })
      writeFileSync(join(h.dir, "outputs", "held_images", "image-7.jpg"), "not mine to replace")
      await assert.rejects(
        () => h.provider.exportPdf(h.workspace, { file: "sample.pdf", to: "md", outPath: "outputs/held.md" }),
        isSourceError("INPUT_INVALID"),
      )
      assert.equal(readFileSync(join(h.dir, "outputs", "held_images", "image-7.jpg"), "utf8"), "not mine to replace")

      // A figures folder that is itself a link is refused.
      symlinkSync(escaped, join(h.dir, "outputs", "linked_images"))
      await assert.rejects(
        () => h.provider.exportPdf(h.workspace, { file: "sample.pdf", to: "md", outPath: "outputs/linked.md" }),
        isSourceError("INPUT_INVALID"),
      )

      // A folder that is a plain file where the figures folder should be is refused.
      writeFileSync(join(h.dir, "outputs", "afile_images"), "x")
      await assert.rejects(
        () => h.provider.exportPdf(h.workspace, { file: "sample.pdf", to: "md", outPath: "outputs/afile.md" }),
        isSourceError("INPUT_INVALID"),
      )

      // An explicit imagesDir is held to the same rule.
      mkdirSync(join(h.dir, "mine"), { recursive: true })
      symlinkSync(join(escaped, "stolen2.jpg"), join(h.dir, "mine", "image-1.jpg"))
      await assert.rejects(
        () => h.provider.exportPdf(h.workspace, {
          file: "sample.pdf",
          to: "md",
          outPath: "outputs/explicit.md",
          imagesDir: "mine",
        }),
        isSourceError("INPUT_INVALID"),
      )
    } finally {
      rmSync(escaped, { recursive: true, force: true })
    }
  } finally {
    h.cleanup()
  }
})

test("an export accepts an empty figures folder, and never creates the folder itself", async () => {
  const h = harness()
  try {
    // A fresh folder is named explicitly and not created: upstream makes it when it has a figure for it.
    const fresh = (await h.provider.exportPdf(h.workspace, {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/fresh.md",
    })) as unknown as Answer
    assert.equal(fresh.command, "export")
    assert.ok(fresh.flags.includes("--images-dir"))
    assert.equal(existsSync(join(h.dir, "outputs", "fresh_images")), false, "the export created the figures folder itself")

    // An empty folder that already exists is accepted, because nothing can be replaced through it.
    mkdirSync(join(h.dir, "outputs", "empty_images"), { recursive: true })
    const empty = (await h.provider.exportPdf(h.workspace, {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/empty.md",
    })) as unknown as Answer
    assert.ok(empty.flags.includes("--images-dir"))

    // An explicit, empty imagesDir is accepted as well.
    mkdirSync(join(h.dir, "chosen"), { recursive: true })
    const chosen = (await h.provider.exportPdf(h.workspace, {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/chosen.md",
      imagesDir: "chosen",
    })) as unknown as Answer
    assert.ok(chosen.flags.includes("--images-dir"))

    // `images: "none"` writes no figures, so nothing is confined and nothing is created.
    const none = (await h.provider.exportPdf(h.workspace, {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/plain.md",
      images: "none",
    })) as unknown as Answer
    assert.equal(none.flags.includes("--images-dir"), false)
    assert.equal(existsSync(join(h.dir, "outputs", "plain_images")), false)

    // A non-Markdown export writes no figures either.
    const txt = (await h.provider.exportPdf(h.workspace, {
      file: "sample.pdf",
      to: "txt",
      outPath: "outputs/plain.txt",
    })) as unknown as Answer
    assert.equal(txt.flags.includes("--images-dir"), false)
  } finally {
    h.cleanup()
  }
})

test("diff refuses a page selection, because upstream's whole-document change list ignores it", async () => {
  const h = harness()
  try {
    await assert.rejects(
      () => h.provider.diff(h.workspace, { left: "sample.pdf", right: "other.pdf", pages: "1-2" }),
      isSourceError("INPUT_INVALID"),
    )
    // A text diff does honour pages, so it is passed on there.
    const textdiff = (await h.provider.diff(h.workspace, {
      left: "sample.pdf",
      right: "other.pdf",
      textOnly: true,
      pages: "1-2",
    })) as unknown as Answer
    assert.equal(textdiff.command, "textdiff")
    assert.ok(textdiff.flags.includes("--pages"))
  } finally {
    h.cleanup()
  }
})

test("an accepted exit 1 with empty stdout fails closed, and grep's quiet exit 1 is still an empty result", async () => {
  const h = harness()
  try {
    // A `diff` that exits 1 must have printed its change list. If it printed nothing, the run failed, and reading
    // that as an empty answer would hide the failure.
    const seen: string[][] = []
    const runner = new DarklineRunner({
      options: readOptions({ binaryPath: writeFakeDarklineScript(h.dir) }),
      exec: async (_file, args) => {
        seen.push([...args])
        const failure = Object.assign(new Error("exited 1"), { code: 1, stdout: "", stderr: "" })
        throw failure
      },
    })
    const provider = createDarklineProvider(runner)
    await assert.rejects(
      () => provider.diff(h.workspace, { left: "sample.pdf", right: "other.pdf" }),
      isSourceError("UNAVAILABLE"),
    )
    assert.ok((seen[0] ?? []).includes("--json"), "the diff run asked for JSON")

    // grep prints nothing when nothing matched, which is its own answer, so its exit 1 stays an empty result.
    const quiet = new DarklineRunner({
      options: readOptions({ binaryPath: writeFakeDarklineScript(h.dir) }),
      exec: async () => {
        throw Object.assign(new Error("exited 1"), { code: 1, stdout: "", stderr: "" })
      },
    })
    const answer = await createDarklineProvider(quiet).search(h.workspace, {
      mode: "grep",
      files: ["sample.pdf"],
      query: "nothing",
    })
    assert.deepEqual(answer, { schema: "reader.grep/1", records: [] })
  } finally {
    h.cleanup()
  }
})

test("a Markdown export preview names the figures folder it will write into", async () => {
  const ws = createTempWorkspace("pdf-export-preview-")
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const preview = (await run(handlers, "plan_export", {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/report.md",
    })) as { changes: readonly string[] }
    assert.ok(
      preview.changes.some((line) => line.includes('"outputs/report_images"')),
      `the preview did not name the figures folder: ${preview.changes.join(" | ")}`,
    )

    // A non-Markdown export writes no figures, so nothing is named.
    const txt = (await run(handlers, "plan_export", {
      file: "sample.pdf",
      to: "txt",
      outPath: "outputs/report.txt",
    })) as { changes: readonly string[] }
    assert.equal(txt.changes.some((line) => line.includes("figures")), false)

    // Neither does `images: "none"`.
    const none = (await run(handlers, "plan_export", {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/plain.md",
      images: "none",
    })) as { changes: readonly string[] }
    assert.equal(none.changes.some((line) => line.includes("figures")), false)

    // A folder the person chose is named as they wrote it.
    const chosen = (await run(handlers, "plan_export", {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/chosen.md",
      imagesDir: "assets/figures",
    })) as { changes: readonly string[] }
    assert.ok(chosen.changes.some((line) => line.includes('"assets/figures"')))
  } finally {
    ws.cleanup()
  }
})

test("grep streams multi-line and multi-file reader.grep/1 records through one envelope", async () => {
  const h = harness()
  try {
    const answer = await h.provider.search(h.workspace, {
      mode: "grep",
      files: ["sample.pdf", "other.pdf"],
      query: "x",
    }) as unknown as { schema: string; records: Array<{ schema: string; file: string; page?: number; count?: number }> }
    assert.equal(answer.schema, "reader.grep/1")
    assert.equal(answer.records.length, 2)
    assert.deepEqual(answer.records.map((record) => record.schema), ["reader.grep/1", "reader.grep/1"])
    assert.deepEqual(answer.records.map((record) => record.file), [join(h.dir, "sample.pdf"), join(h.dir, "other.pdf")])
    const counted = await new DarklineRunner({
      options: readOptions({ binaryPath: writeFakeDarklineScript(h.dir) }),
      exec: async () => ({ stdout: '{"schema":"reader.grep/1","file":"sample.pdf","count":3}\n', stderr: "" }),
    }).runJson({ command: ["grep"], positionals: ["x", join(h.dir, "sample.pdf")], cwd: h.dir })
    assert.equal((counted.records as Array<{ count?: number }>)[0]?.count, 3)
  } finally {
    h.cleanup()
  }
})

test("diff exposes change-list, visual and text modes with their upstream schemas and controls", async () => {
  const h = harness()
  try {
    writeFileSync(join(h.dir, "different.pdf"), "%PDF-1.7\n3 0 obj<<>>endobj\n")
    const changes = (await h.provider.diff(h.workspace, {
      left: "sample.pdf",
      right: "different.pdf",
      ignoreCase: true,
      ignorePunctuation: true,
      noGraphics: true,
      noForms: true,
      annotations: true,
      anchors: true,
    })) as Record<string, unknown> & { readonly args?: readonly string[] }
    assert.equal(changes.schema, "reader.diff/2")
    for (const flag of ["--ignore-case", "--ignore-punctuation", "--no-graphics", "--no-forms", "--annotations", "--anchors"]) {
      assert.ok((changes.args ?? []).includes(flag), `change-list diff missing ${flag}`)
    }
    assert.equal((changes.args ?? []).includes("--schema=1"), false)

    const visual = (await h.provider.diff(h.workspace, {
      left: "sample.pdf",
      right: "different.pdf",
      mode: "visual",
      pages: "1-2",
      pagesB: "1",
      dpi: 120,
      threshold: 10,
      minPixels: 2,
    })) as Record<string, unknown> & { readonly args?: readonly string[] }
    assert.equal(visual.schema, "reader.diff/1")
    for (const flag of ["--schema=1", "--pages=1-2", "--pages-b=1", "--dpi=120", "--threshold=10", "--min-pixels=2"]) {
      assert.ok((visual.args ?? []).includes(flag), `visual diff missing ${flag}`)
    }

    const text = (await h.provider.diff(h.workspace, {
      left: "sample.pdf",
      right: "different.pdf",
      mode: "text",
      pages: "1-2",
      pagesB: "2",
      context: 3,
      exact: true,
      ignoreCase: true,
    })) as Record<string, unknown> & { readonly args?: readonly string[] }
    assert.equal(text.schema, "reader.textdiff/1")
    assert.equal(text.command, "textdiff")
    for (const flag of ["--pages=1-2", "--pages-b=2", "--context=3", "--exact", "--ignore-case"]) {
      assert.ok((text.args ?? []).includes(flag), `text diff missing ${flag}`)
    }

    for (const bad of [
      { left: "sample.pdf", right: "other.pdf", pages: "1" },
      { left: "sample.pdf", right: "other.pdf", mode: "text" as const, dpi: 96 },
      { left: "sample.pdf", right: "other.pdf", mode: "visual" as const, ignorePunctuation: true },
      { left: "sample.pdf", right: "other.pdf", mode: "visual" as const, textOnly: true },
    ]) {
      await assert.rejects(() => h.provider.diff(h.workspace, bad), isSourceError("INPUT_INVALID"), JSON.stringify(bad))
    }
  } finally {
    h.cleanup()
  }
})

test("render keeps given extensions, infers format without forcing one, and enforces sizing conflicts", async () => {
  const h = harness()
  try {
    const inferred = (await h.provider.render(h.workspace, {
      file: "sample.pdf",
      output: "outputs/page-{page}.jpg",
      pages: "1",
    })) as unknown as { readonly schema: string; readonly args?: readonly string[]; readonly outputs: Array<{ path: string }> }
    assert.equal(inferred.schema, "reader.render/1")
    assert.equal((inferred.args ?? []).some((arg) => arg.startsWith("--format=")), false)
    assert.equal(inferred.outputs[0]?.path, join(h.dir, "outputs", "page-1.jpg"))
    assert.equal(existsSync(join(h.dir, "outputs", "page-1.jpg")), true)
    assert.equal(existsSync(join(h.dir, "outputs", "page-1.jpg.png")), false)

    const explicit = (await h.provider.render(h.workspace, {
      file: "sample.pdf",
      output: "outputs/explicit-{page}.png",
      pages: "1",
      format: "jpg",
      width: 100,
      region: "0,0,10,10",
      noAnnotations: true,
      darkPages: true,
      background: "#ffffff",
      columns: 2,
      sheet: "outputs/sheet.png",
    })) as unknown as { readonly args?: readonly string[]; readonly sheet?: { path: string } }
    const args = explicit.args ?? []
    assert.ok(args.includes("--format=jpeg"))
    assert.ok(args.includes("--width=100"))
    assert.ok(args.includes("--region=0,0,10,10"))
    assert.ok(args.includes("--no-annotations"))
    assert.ok(args.includes("--dark-pages"))
    assert.equal(explicit.sheet?.path, join(h.dir, "outputs", "sheet.png"))

    for (const bad of [
      { file: "sample.pdf", output: "outputs/x.png", scale: 1, dpi: 96 },
      { file: "sample.pdf", output: "outputs/x.png", scale: 1, width: 100 },
      { file: "sample.pdf", output: "outputs/x.png", dpi: 96, thumbnail: 64 },
      { file: "sample.pdf", output: "outputs/x.png", width: 100, height: 100 },
      { file: "sample.pdf", output: "outputs/x.png", width: 100, thumbnail: 64 },
      { file: "sample.pdf", output: "outputs/x.png", region: "-1,0,10,10" },
    ]) {
      await assert.rejects(() => h.provider.render(h.workspace, bad), isSourceError("INPUT_INVALID"), JSON.stringify(bad))
    }
  } finally {
    h.cleanup()
  }
})

test("export passes documented upstream options and rejects the unsupported json target", async () => {
  const h = harness()
  try {
    const answer = (await h.provider.exportPdf(h.workspace, {
      file: "sample.pdf",
      to: "md",
      outPath: "outputs/options.md",
      pages: "1",
      frontMatter: true,
      textMode: "layout",
      pageBreaks: "ff",
      keepFurniture: true,
      tables: "stream",
      sheets: "page",
      ocr: "auto",
      lang: ["en"],
      fast: true,
      dpi: 150,
    })) as unknown as { readonly args?: readonly string[]; readonly output?: string }
    const args = answer.args ?? []
    for (const flag of [
      "--front-matter", "--text-mode=layout", "--page-breaks=ff", "--keep-furniture",
      "--tables=stream", "--sheets=page", "--ocr=auto", "--lang=en", "--fast", "--dpi=150",
    ]) {
      assert.ok(args.includes(flag), `export missing ${flag}`)
    }
    assert.equal(answer.output, join(h.dir, "outputs", "options.md"))
    await assert.rejects(
      () => h.provider.exportPdf(h.workspace, { file: "sample.pdf", to: "json" as never, outPath: "outputs/options.json" }),
      isSourceError("INPUT_INVALID"),
    )
  } finally {
    h.cleanup()
  }
})

test("Darkline 1.2 info flags, standards/watermarks sections, webp/dark-pages render, linearize compress, and layout/standards transforms match upstream CLI", async () => {
  const h = harness()
  try {
    const info = (await h.provider.info(h.workspace, {
      file: "sample.pdf",
      sections: ["info", "standards", "watermarks"],
      sizes: true,
      colors: true,
      standards: true,
    })) as Record<string, Answer>
    assert.equal(info.info?.command, "info")
    assert.ok(info.info?.flags.includes("--sizes"))
    assert.ok(info.info?.flags.includes("--colors"))
    assert.ok(info.info?.flags.includes("--standards"))
    assert.equal(info.standards?.command, "standards")
    assert.equal(info.watermarks?.command, "watermarks")

    await assert.rejects(
      () => h.provider.info(h.workspace, { file: "sample.pdf", sections: ["outline"], sizes: true }),
      isSourceError("INPUT_INVALID"),
    )

    const webp = (await h.provider.render(h.workspace, {
      file: "sample.pdf",
      output: "outputs/dark-{page}.webp",
      format: "webp",
      darkPages: true,
    })) as unknown as Answer
    assert.equal(webp.command, "render")
    assert.ok(webp.flags.includes("--dark-pages"))
    assert.ok(webp.flags.includes("--format"))

    const compressed = (await h.provider.transform(h.workspace, {
      op: "compress",
      files: ["sample.pdf"],
      outPath: "outputs/linear.pdf",
      linearize: true,
    })) as unknown as Answer
    assert.equal(compressed.command, "compress")
    assert.ok(compressed.flags.includes("--linearize"))

    const nup = (await h.provider.transform(h.workspace, {
      op: "nup",
      files: ["sample.pdf"],
      outPath: "outputs/nup.pdf",
      perSheet: 4,
      sheet: "a4",
      landscape: true,
      order: "col",
      gutter: 8,
      margin: 16,
      noAutoRotate: true,
      pages: "1",
    })) as unknown as Answer
    assert.equal(nup.command, "nup")
    for (const flag of ["--per-sheet", "--sheet", "--landscape", "--order", "--gutter", "--margin", "--no-auto-rotate", "--pages"]) {
      assert.ok(nup.flags.includes(flag), `nup missing ${flag}`)
    }

    const booklet = (await h.provider.transform(h.workspace, {
      op: "booklet",
      files: ["sample.pdf"],
      outPath: "outputs/booklet.pdf",
      sheet: "letter",
      rtl: true,
    })) as unknown as Answer
    assert.equal(booklet.command, "booklet")
    assert.ok(booklet.flags.includes("--rtl"))

    const margins = (await h.provider.transform(h.workspace, {
      op: "margins",
      files: ["sample.pdf"],
      outPath: "outputs/margins.pdf",
      all: 12,
      centre: true,
    })) as unknown as Answer
    assert.equal(margins.command, "margins")
    assert.ok(margins.flags.includes("--all"))
    assert.ok(margins.flags.includes("--centre"))

    const greyscale = (await h.provider.transform(h.workspace, {
      op: "greyscale",
      files: ["sample.pdf"],
      outPath: "outputs/grey.pdf",
      noMarkup: true,
    })) as unknown as Answer
    assert.equal(greyscale.command, "greyscale")
    assert.ok(greyscale.flags.includes("--no-markup"))

    const pdfaCheck = (await h.provider.transform(h.workspace, {
      op: "pdfa",
      files: ["sample.pdf"],
      checkOnly: true,
    })) as unknown as Answer
    assert.equal(pdfaCheck.command, "pdfa")
    assert.ok(pdfaCheck.flags.includes("--check"))
    assert.equal(pdfaCheck.flags.includes("-o"), false)

    const pdfaWrite = (await h.provider.transform(h.workspace, {
      op: "pdfa",
      files: ["sample.pdf"],
      outPath: "outputs/archive.pdf",
    })) as unknown as Answer
    assert.equal(pdfaWrite.command, "pdfa")
    assert.ok(pdfaWrite.flags.includes("-o"))

    const wmRemove = (await h.provider.transform(h.workspace, {
      op: "remove_watermarks",
      files: ["sample.pdf"],
      outPath: "outputs/clean.pdf",
      remove: "all",
    })) as unknown as Answer
    assert.equal(wmRemove.command, "watermarks")
    assert.ok(wmRemove.flags.includes("--remove"))

    const accRepair = (await h.provider.transform(h.workspace, {
      op: "accessibility_repair",
      files: ["sample.pdf"],
      outPath: "outputs/accessible.pdf",
      title: "Report",
      lang: "en",
      alts: ["1:1=Chart showing revenue"],
      decoratives: ["1:2"],
    })) as unknown as Answer
    assert.equal(accRepair.command, "accessibility-repair")
    for (const flag of ["--title", "--lang", "--alt", "--decorative"]) {
      assert.ok(accRepair.flags.includes(flag), `accessibility-repair missing ${flag}`)
    }

    const hf = (await h.provider.annotate(h.workspace, {
      op: "header_footer",
      file: "sample.pdf",
      outPath: "outputs/hf.pdf",
      topLeft: "{title}",
      bottomRight: "{page}/{pages}",
      skipFirst: true,
      margin: 24,
    })) as unknown as Answer
    assert.equal(hf.command, "header-footer")
    for (const flag of ["--top-left", "--bottom-right", "--skip-first", "--margin"]) {
      assert.ok(hf.flags.includes(flag), `header-footer missing ${flag}`)
    }

    const flat = (await h.provider.form(h.workspace, {
      op: "flatten",
      file: "sample.pdf",
      outPath: "outputs/flat-all.pdf",
      annotations: true,
    })) as unknown as Answer
    assert.equal(flat.command, "form flatten")
    assert.ok(flat.flags.includes("--annotations"))
  } finally {
    h.cleanup()
  }
})
