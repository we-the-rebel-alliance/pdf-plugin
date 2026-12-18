import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { confinePath, ensureConfinedDir } from "../../src/confine.ts"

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

  try {
    const workspace = { directory: ws, projectDirectory: proj }
    const okRead = confinePath(workspace, "doc.pdf", "read")
    assert.equal(okRead.relative, "doc.pdf")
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
        (err: unknown) => err instanceof SourceError && err.code === "INPUT_INVALID",
        `expected INPUT_INVALID for ${bad}`,
      )
    }
    assert.throws(
      () => confinePath(workspace, "link-dir/new.pdf", "write"),
      (err: unknown) => err instanceof SourceError && err.code === "INPUT_INVALID",
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
