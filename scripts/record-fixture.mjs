import { generateKeyPairSync } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { manifest, packageName } from "../src/manifest.ts"
import { createTempWorkspace, normaliseWorkspace, run, runtimeFor } from "../test/support/handlers.ts"

const ws = createTempWorkspace("pdf-fixture-ws-")
try {
  const { handlers } = runtimeFor(ws.workspace)
  const status = await run(handlers, "status", {})

  const actionCases = [
    { id: "pdf.render", plan: "plan_render", commit: "render", input: { file: "fixtures/sample.pdf", pages: "1", output: "outputs/pdf/page-{page}.png" } },
    { id: "pdf.transform", plan: "plan_transform", commit: "transform", input: { op: "compress", files: ["fixtures/sample.pdf"], outPath: "outputs/compressed.pdf", images: true, quality: 70 } },
    { id: "pdf.export", plan: "plan_export", commit: "export", input: { file: "fixtures/sample.pdf", to: "md", outPath: "outputs/sample.md" } },
    { id: "pdf.annotate", plan: "plan_annotate", commit: "annotate", input: { op: "stamp", file: "fixtures/sample.pdf", outPath: "outputs/stamped.pdf", text: "DRAFT" } },
    { id: "pdf.form", plan: "plan_form", commit: "form", input: { op: "flatten", file: "fixtures/sample.pdf", outPath: "outputs/flattened.pdf" } },
    { id: "pdf.redact", plan: "plan_redact", commit: "redact", input: { file: "fixtures/sample.pdf", outPath: "outputs/redacted.pdf", pattern: ["email"] } },
  ]

  const actions = []
  const rpcInputs = {}
  for (const item of actionCases) {
    const planned = await run(handlers, item.plan, item.input)
    const committed = await run(handlers, item.commit, { planId: `plan_fixture_${item.commit}` }, { plan: planned })
    rpcInputs[item.plan] = item.input
    actions.push({
      id: item.id,
      preview: {
        answer: {
          output: planned.output,
          changes: planned.changes,
          cost: planned.cost,
          trust: planned.trust,
        },
      },
      commit: { answer: normaliseWorkspace(committed, ws.dir) },
    })
  }

  const keyPair = generateKeyPairSync("ed25519")
  const publicKey = keyPair.publicKey.export({ type: "spki", format: "pem" }).toString()
  const nowSeconds = 1_800_000_000
  const audience = packageName
  const consumer = "consumer:fixture"
  const account = "default"
  const act = "pdf.redact"
  const capability = "pdf.redact"
  const manifestDigest = manifestHash(manifest)
  const commitInput = { planId: "plan_fixture_redact" }

  const baseRequest = {
    audience,
    consumer,
    capability,
    act,
    actions: { "pdf.redact": "required" },
    account,
    scope: {},
    manifest: manifestDigest,
    now: nowSeconds,
  }

  function token(overrides = {}) {
    return signGrant({
      key: keyPair.privateKey,
      kid: "host_2026_12",
      audience,
      account,
      consumer,
      capability,
      act,
      input: commitInput,
      manifest: manifestDigest,
      iat: nowSeconds - 5,
      exp: nowSeconds + 55,
      jti: "grant_fixture_valid",
      cfm: true,
      ...overrides,
    })
  }

  const fixture = {
    $comment:
      "Recorded from the pdf plugin's own handlers over a temporary workspace and fake Darkline CLI. Zero external calls.",
    plugin: packageName,
    namespace: manifest.plugin.summary,
    events: {
      emitted: [],
      status,
    },
    actions,
    grants: {
      publicKey,
      now: nowSeconds,
      cases: [
        {
          name: "valid host-signed grant verifies",
          request: baseRequest,
          input: commitInput,
          token: token(),
          expect: { ok: true },
        },
        {
          name: "wrong audience is refused",
          request: baseRequest,
          input: commitInput,
          token: token({ jti: "grant_wrong_aud", audience: "@we-the-rebel-alliance/other-plugin" }),
          expect: { ok: false, code: "GRANT_AUDIENCE_MISMATCH" },
        },
        {
          name: "wrong input digest is refused",
          request: baseRequest,
          input: { planId: "plan_fixture_other" },
          token: token({ jti: "grant_wrong_input" }),
          expect: { ok: false, code: "GRANT_DIGEST_MISMATCH" },
        },
        {
          name: "expired grant is refused",
          request: baseRequest,
          input: commitInput,
          token: token({ jti: "grant_expired", iat: nowSeconds - 120, exp: nowSeconds - 60 }),
          expect: { ok: false, code: "GRANT_EXPIRED" },
        },
        {
          name: "replayed jti is refused",
          request: baseRequest,
          input: commitInput,
          token: token({ jti: "grant_replayed" }),
          store: { used: ["grant_replayed"] },
          expect: { ok: false, code: "GRANT_REPLAYED" },
        },
      ],
    },
    rpc: {
      inputs: rpcInputs,
    },
  }

  mkdirSync(new URL("../fixtures", import.meta.url), { recursive: true })
  writeFileSync(new URL("../fixtures/conformance.json", import.meta.url), `${JSON.stringify(fixture, null, 2)}\n`)
  console.log("wrote fixtures/conformance.json")
} finally {
  ws.cleanup()
}
