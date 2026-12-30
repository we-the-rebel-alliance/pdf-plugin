/**
 * The docs against the files that decide them, so a bump or a rename cannot leave a page behind.
 */
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

function pages(): string[] {
  const docs = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path}`)
  return ["README.md", "AGENTS.md", "CONTRIBUTING.md", ...docs]
}

interface Manifest {
  readonly version?: string
  readonly devDependencies?: Record<string, string>
  readonly capabilities?: { readonly plugin?: { readonly host?: { readonly opencode?: string; readonly tested?: readonly string[] } } }
}

const manifest = JSON.parse(read("package.json")) as Manifest

test("every page names only the exact supported OpenCode host, and the package pins agree", () => {
  const host = manifest.capabilities?.plugin?.host
  assert.equal(host?.opencode, "2.6.7")
  // Tested stays empty until a stock binary pass is recorded.
  assert.deepEqual(host?.tested, [])
  for (const name of ["@opencode/plugin", "@opencode/sdk"]) {
    assert.equal(String(manifest.devDependencies?.[name]), host?.opencode, `${name} pin must match the host target`)
  }
  const pagesText = pages().map((page) => ({ page, text: read(page) }))
  const shapes = [
    /@opencode\/(?:plugin|sdk)`? (\d+\.\d+\.\d+)/g,
    /(?:installs?|real|on) OpenCode `?(\d+\.\d+\.\d+)`?/g,
    /supports OpenCode `?(\d+\.\d+\.\d+)`?/g,
    /exact `?(\d+\.\d+\.\d+)`? host/g,
  ]
  for (const { page, text } of pagesText) {
    for (const shape of shapes) {
      for (const match of text.matchAll(shape)) {
        assert.equal(match[1], host?.opencode, `${page} names OpenCode ${match[1]}`)
      }
    }
    assert.doesNotMatch(text, /tested on `?2\.6\.4`?/, `${page} claims an untested host`)
    assert.doesNotMatch(text, /OpenCode `?2\.5\.1`?/, `${page} names the old floor host`)
  }
})

test("every page names the contract release and commit the lockfile resolves", () => {
  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Record<string, { readonly version?: string; readonly resolved?: string }>
  }
  const contract = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]
  assert.ok(contract?.version !== undefined)
  assert.ok(contract.resolved !== undefined)
  const commit = /#([0-9a-f]{40})$/.exec(contract.resolved)?.[1]
  assert.ok(commit !== undefined)
  assert.match(String(manifest.devDependencies?.["@we-the-rebel-alliance/plugin-contract"]), new RegExp(`#v${contract.version.replace(/\./g, "\\.")}$`))
  for (const { page, text } of pages().map((page) => ({ page, text: read(page) }))) {
    for (const match of text.matchAll(/plugin-contract` v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g)) {
      assert.equal(match[1], contract.version, `${page} names plugin-contract v${match[1]}`)
    }
    for (const match of text.matchAll(/plugin-contract\.git#v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g)) {
      assert.equal(match[1], contract.version, `${page} pins plugin-contract #v${match[1]}`)
    }
    for (const match of text.matchAll(/`([0-9a-f]{40})`/g)) {
      if (page === "docs/development/release.md") continue
      assert.equal(match[1], commit, `${page} names commit ${match[1]} instead of ${commit}`)
    }
  }
})

test("the release docs show a version placeholder", () => {
  const page = read("docs/development/release.md")
  assert.match(page, /plugin-kit release <version>/)
  assert.doesNotMatch(page, /plugin-kit release \d+\.\d+\.\d+/)
})

test("every page reads the page it links to, and the docs site names every page", () => {
  for (const file of pages()) {
    const text = read(file).replace(/```[\s\S]*?```/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/`[^`\n]*`/g, "")
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = match[1] ?? ""
      if (/^(?:https?:|mailto:|#)/.test(link)) continue
      const path = link.split("#")[0] ?? ""
      if (path === "") continue
      assert.ok(existsSync(join(dirname(join(root, file)), path)), `${file} links to ${link}, which does not exist`)
    }
  }
  const nav = [...read("mkdocs.yml").matchAll(/:\s*([\w./-]+\.md)\s*$/gm)].map((match) => match[1] ?? "")
  assert.ok(nav.length > 0)
  const navved = new Set(nav)
  const unnavved = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .filter((path) => !/^fonts\/.+\/ATTRIBUTION\.md$/.test(path))
    .filter((path) => !navved.has(path))
  assert.deepEqual(unnavved, [])
  for (const page of navved) assert.ok(existsSync(join(root, "docs", page)))
})

test("every suite under test/ is named on the testing page, and in AGENTS.md", () => {
  const suites = readdirSync(join(root, "test"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".test.ts"))
    .map((path) => `test/${path}`)
  assert.ok(suites.length > 0)
  for (const page of ["docs/development/testing.md", "AGENTS.md"]) {
    const text = read(page)
    for (const suite of suites) assert.ok(text.includes(suite), `${page} does not name ${suite}`)
  }
})

test("the errors page says what the generated errors table says", () => {
  const generated = /<!-- generated:errors -->([\s\S]*?)<!-- \/generated:errors -->/.exec(read("README.md"))?.[1] ?? ""
  const rows = (block: string): Map<string, string> =>
    new Map([...block.matchAll(/^\| `([A-Z_]+)` \| (.+?) \|$/gm)].map((match) => [match[1] ?? "", match[2] ?? ""]))
  const table = rows(generated)
  assert.ok(table.size > 0)
  const page = rows(read("docs/reference/errors.md"))
  for (const [code, meaning] of table) {
    assert.equal(page.get(code), meaning)
  }
  assert.equal(page.size, table.size)
})

test("the Pages caller grants the shared checkout read access and only the publication rights it needs", () => {
  const file = new URL("../../.github/workflows/docs.yml", import.meta.url)
  const workflow = parse(readFileSync(file, "utf8")) as {
    jobs: { pages: { uses: string; permissions: Record<string, string> } }
  }
  const pages = workflow.jobs.pages
  assert.match(pages.uses, /^we-the-rebel-alliance\/\.github\/\.github\/workflows\/reusable-docs-publish\.yml@[a-f0-9]{40}$/)
  assert.deepEqual(pages.permissions, { contents: "read", pages: "write", "id-token": "write" })
})
