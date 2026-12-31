import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { checkManifest, manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { methodEntries } from "@we-the-rebel-alliance/plugin-contract/register"
import {
  ANNOTATE_INPUT,
  EXPORT_INPUT,
  FORM_INPUT,
  REDACT_INPUT,
  RENDER_INPUT,
  TRANSFORM_INPUT,
} from "../../src/handlers/schemas.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { createTempWorkspace, runtimeFor } from "../support/handlers.ts"

test("the package is named for its repository, and the manifest keeps the plugin id", () => {
  assert.equal(manifest.plugin.name, "pdf")
  assert.equal(packageName, "@we-the-rebel-alliance/pdf-plugin")
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
  assert.equal(version, pkg.version)
  assert.equal(checkManifest(manifest).ok, true)
  assert.match(manifestHash(manifest), /^sha256:[0-9a-f]{64}$/)
  assert.equal(manifest.accounts, undefined)
})

test("the manifest and the handler table declare the same 17 methods and exclude scan", () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const entries = methodEntries(manifest, handlers)
    assert.deepEqual(entries.map((entry) => entry.name).sort(), Object.keys(manifest.methods).sort())
    assert.equal(entries.length, 17)
    assert.equal(Object.hasOwn(manifest.methods, "scan"), false)
    for (const entry of entries) {
      assert.equal(entry.item.accounts, "none")
    }
    assert.equal(manifest.methods.redact?.effect, undefined)
    assert.equal(manifest.methods.redact?.class, "delete")
    assert.equal(manifest.methods.export?.effect, undefined)
    assert.equal(manifest.methods.export?.class, "export")
  } finally {
    ws.cleanup()
  }
})

test("every action is a declared preview and commit, every input property has a title, and output is inner schema", () => {
  assert.deepEqual(
    manifest.actions.map((a) => a.id),
    ["pdf.render", "pdf.transform", "pdf.export", "pdf.annotate", "pdf.form", "pdf.redact"],
  )
  for (const action of manifest.actions) {
    const preview = manifest.methods[action.preview]
    const commit = manifest.methods[action.commit]
    assert.equal(preview?.class, "read", `${action.preview} is not a read`)
    assert.equal(preview?.plans, true, `${action.preview} does not declare plans: true`)
    assert.equal(commit?.commits, action.preview, `${action.commit} does not commit ${action.preview}`)
    const properties = (action.input as { readonly properties?: Record<string, { readonly title?: unknown }> }).properties ?? {}
    assert.ok(Object.keys(properties).length > 0, `${action.id} declares no input property`)
    for (const [name, schema] of Object.entries(properties)) {
      assert.equal(typeof schema.title, "string", `${action.id}'s input property ${name} carries no title`)
      assert.ok(String(schema.title).length > 0)
    }
    const outProps = (action.output as { readonly properties?: Record<string, unknown> }).properties ?? {}
    assert.equal("trust" in outProps, false, `${action.id} output must be inner schema without trust`)
  }
  const redact = manifest.actions.find((a) => a.id === "pdf.redact")
  assert.equal(redact?.reversible, false)
  assert.deepEqual(redact?.effects, ["irreversible"])
  for (const action of manifest.actions) {
    if (action.id === "pdf.redact") continue
    assert.deepEqual(action.effects, ["local"], `${action.id} is local`)
    // The local actions write new workspace files but declare no tested undo action, so they are not reversible.
    assert.equal(action.reversible, false, `${action.id} declares no undo action`)
    assert.equal("undo" in action, false)
  }
})

test("every tool description is one line of at most 300 characters, and the namespace at most 400", () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    for (const [name, handler] of Object.entries(handlers)) {
      assert.ok(handler.description.length > 0, `${name} has no description`)
      assert.ok(handler.description.length <= 300, `${name}'s description is ${handler.description.length} characters`)
      assert.doesNotMatch(handler.description, /[\r\n]/, `${name}'s description is not one line`)
    }
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      readonly capabilities: { readonly plugin: { readonly summary: string } }
    }
    const summary = pkg.capabilities.plugin.summary
    assert.equal(summary, manifest.plugin.summary)
    assert.ok(summary.length > 0 && summary.length <= 400, `the namespace line is ${summary.length} characters`)
    assert.doesNotMatch(summary, /[\r\n]/, "the namespace line is not one line")
  } finally {
    ws.cleanup()
  }
})

test("the plugin is account-free and presents no sign-in", () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    readonly capabilities: { readonly options: { readonly properties: Record<string, unknown> } }
    readonly version: string
    readonly devDependencies: Record<string, string>
  }
  assert.equal(manifest.version, 2)
  assert.equal(manifest.plugin.host.opencode, "2.6.7")
  assert.deepEqual(manifest.plugin.host.tested, [])
  assert.equal(pkg.version, "0.0.8")
  assert.equal(pkg.devDependencies["@opencode/plugin"], "2.6.7")
  assert.equal(pkg.devDependencies["@opencode/sdk"], "2.6.7")
  assert.equal(manifest.accounts, undefined)
  assert.equal("accounts" in pkg.capabilities.options.properties, false)
  for (const [name, method] of Object.entries(manifest.methods)) {
    assert.equal(method.accounts, "none", `${name} takes no account`)
  }
  const presentation = JSON.parse(readFileSync(new URL("../../presentation.v1.json", import.meta.url), "utf8")) as Record<string, unknown>
  assert.equal(presentation.schemaVersion, 1)
  assert.equal("connection" in presentation, false)
})

test("every action's declared input is the handler's own schema, so a flag change cannot leave one behind", () => {
  const expected: Readonly<Record<string, unknown>> = {
    "pdf.render": RENDER_INPUT,
    "pdf.transform": TRANSFORM_INPUT,
    "pdf.export": EXPORT_INPUT,
    "pdf.annotate": ANNOTATE_INPUT,
    "pdf.form": FORM_INPUT,
    "pdf.redact": REDACT_INPUT,
  }
  for (const action of manifest.actions) {
    assert.deepEqual(action.input, expected[action.id], `${action.id}'s manifest input is not its handler schema`)
  }
})
