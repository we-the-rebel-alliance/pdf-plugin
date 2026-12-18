import assert from "node:assert/strict"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { confinePath, ensureConfinedDir } from "../../src/confine.ts"

const isInputInvalid = (err: unknown): boolean => err instanceof SourceError && err.code === "INPUT_INVALID"

test("confinePath permits files inside workspace and projectDirectory and rejects escapes", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-confine-"))
  const ws = join(root, "ws")
  const proj = join(root, "proj")
  const outside = join(root, "outside")
  mkdirSync(join(ws, ".git"), { recursive: true })
  mkdirSync(proj, { recursive: true })
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(ws, "doc.pdf"), "%PDF")
  writeFileSync(join(ws, ".git", "config"), "x")
  writeFileSync(join(proj, "shared.pdf"), "%PDF")
  writeFileSync(join(outside, "secret.pdf"), "%PDF")
  symlinkSync(join(outside, "secret.pdf"), join(ws, "link-out.pdf"))
  symlinkSync(outside, join(ws, "link-dir"))
  // A link whose target does not exist: writing through it would create the target, wherever it points.
  symlinkSync(join(outside, "dangling.pdf"), join(ws, "dangling.pdf"))
  symlinkSync(join(outside, "dangling-dir"), join(ws, "dangling-dir"))

  try {
    const workspace = { directory: ws, projectDirectory: proj }
    const okRead = confinePath(workspace, "doc.pdf", "read")
    assert.equal(okRead.relative, "doc.pdf")
    // The absolute path is what a provider passes on, so it must be the real one.
    assert.equal(okRead.absolute, join(okRead.root, "doc.pdf"))
    const projRead = confinePath(workspace, join(proj, "shared.pdf"), "read")
    assert.equal(projRead.absolute.endsWith("shared.pdf"), true)

    const okWrite = confinePath(workspace, "outputs/pdf/out.png", "write")
    assert.equal(okWrite.relative, "outputs/pdf/out.png")

    const dir = ensureConfinedDir(workspace, "outputs/pdf")
    assert.equal(dir.relative, "outputs/pdf")

    for (const bad of [
      "",
      "   ",
      "doc\0.pdf",
      "-",
      "~/secret.pdf",
      "https://example.com/a.pdf",
      "file:///etc/passwd",
      "../outside/secret.pdf",
      "sub/../../outside/secret.pdf",
      `${outside}/secret.pdf`,
      ".git/config",
      "link-out.pdf",
      "link-dir/secret.pdf",
    ]) {
      assert.throws(
        () => confinePath(workspace, bad, "read"),
        isInputInvalid,
        `expected INPUT_INVALID for ${bad}`,
      )
    }
    assert.throws(() => confinePath(workspace, "link-dir/new.pdf", "write"), isInputInvalid)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a dangling symlink pointing outside the workspace is refused for writes, so nothing escapes", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-confine-dangling-"))
  const ws = join(root, "ws")
  const outside = join(root, "outside")
  mkdirSync(ws, { recursive: true })
  mkdirSync(outside, { recursive: true })
  symlinkSync(join(outside, "created.pdf"), join(ws, "escape.pdf"))
  symlinkSync(join(outside, "created"), join(ws, "escape-dir"))
  symlinkSync(join(outside, "created-deep.pdf"), join(ws, "deep.pdf"))
  mkdirSync(join(ws, "inner"), { recursive: true })
  symlinkSync(join(outside, "nested.pdf"), join(ws, "inner", "nested.pdf"))

  try {
    assert.throws(() => confinePath({ directory: ws }, "escape.pdf", "write"), isInputInvalid)
    assert.throws(() => confinePath({ directory: ws }, "escape-dir/new.pdf", "write"), isInputInvalid)
    assert.throws(() => confinePath({ directory: ws }, "deep.pdf", "write"), isInputInvalid)
    assert.throws(() => confinePath({ directory: ws }, "inner/nested.pdf", "write"), isInputInvalid)
    // Nothing was created outside the workspace, which is the harm the refusal prevents.
    assert.equal(existsSync(join(outside, "created.pdf")), false)
    assert.equal(existsSync(join(outside, "created")), false)
    assert.equal(existsSync(join(outside, "nested.pdf")), false)
    // The link is still there, untouched.
    assert.equal(lstatSync(join(ws, "escape.pdf")).isSymbolicLink(), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a symlink whose target is inside the workspace is allowed, and a real file is never mistaken for a link", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-confine-inside-"))
  const ws = join(root, "ws")
  mkdirSync(join(ws, "targets"), { recursive: true })
  writeFileSync(join(ws, "targets", "real.pdf"), "%PDF")
  symlinkSync(join(ws, "targets", "real.pdf"), join(ws, "inside.pdf"))
  symlinkSync(join(ws, "targets"), join(ws, "inside-dir"))

  try {
    const read = confinePath({ directory: ws }, "inside.pdf", "read")
    assert.equal(read.absolute, join(read.root, "targets", "real.pdf"))
    const write = confinePath({ directory: ws }, "inside-dir/new.pdf", "write")
    assert.equal(write.absolute, join(write.root, "targets", "new.pdf"))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("confining an already confined absolute path is idempotent, so a path is never reinterpreted", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-confine-idempotent-"))
  const ws = join(root, "ws")
  mkdirSync(join(ws, "docs"), { recursive: true })
  writeFileSync(join(ws, "docs", "report.pdf"), "%PDF")

  try {
    const once = confinePath({ directory: ws }, "docs/report.pdf", "read")
    const twice = confinePath({ directory: ws }, once.absolute, "read")
    assert.equal(twice.absolute, once.absolute)
    assert.equal(twice.relative, once.relative)

    // A relative path with `..` is refused outright, so it can never be re-resolved against another base.
    assert.throws(() => confinePath({ directory: ws }, "docs/../docs/report.pdf", "read"), isInputInvalid)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("projectDirectory is confined without double-confining, and reports what a person sees", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-confine-project-"))
  const ws = join(root, "ws")
  const proj = join(root, "proj")
  mkdirSync(join(ws, "src"), { recursive: true })
  mkdirSync(proj, { recursive: true })
  writeFileSync(join(proj, "report.pdf"), "%PDF")
  writeFileSync(join(ws, "src", "local.pdf"), "%PDF")

  try {
    const workspace = { directory: ws, projectDirectory: proj }

    // A file that exists only under the project directory resolves to itself, not to a path under the workspace.
    const shared = confinePath(workspace, join(proj, "report.pdf"), "read")
    assert.equal(shared.absolute, join(shared.root, "report.pdf"))
    assert.equal(shared.root, proj)
    // The reported path is relative to the project root, which is where the file really is.
    assert.equal(shared.relative, "report.pdf")

    // A workspace file is reported relative to the workspace, the primary root.
    const local = confinePath(workspace, "src/local.pdf", "read")
    assert.equal(local.root, ws)
    assert.equal(local.relative, "src/local.pdf")

    // Confining the confined path again changes nothing: no second resolution against a different base.
    const again = confinePath(workspace, shared.absolute, "read")
    assert.equal(again.absolute, shared.absolute)
    assert.equal(again.root, shared.root)
    assert.equal(again.relative, shared.relative)

    // A relative path is resolved against the workspace, never the project directory.
    assert.throws(() => confinePath(workspace, "report.pdf", "read"), isInputInvalid)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a file written through a projectDirectory path is readable again as the same file", () => {
  const root = mkdtempSync(join(tmpdir(), "pdf-confine-roundtrip-"))
  const ws = join(root, "ws")
  const proj = join(root, "proj")
  mkdirSync(ws, { recursive: true })
  mkdirSync(join(proj, "out"), { recursive: true })

  try {
    const workspace = { directory: ws, projectDirectory: proj }
    const target = confinePath(workspace, join(proj, "out", "result.pdf"), "write")
    writeFileSync(target.absolute, "%PDF result")
    const read = confinePath(workspace, target.absolute, "read")
    assert.equal(read.absolute, target.absolute)
    assert.equal(readFileSync(read.absolute, "utf8"), "%PDF result")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
