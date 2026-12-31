/**
 * Drift checks for the host-supplied native asset pins, notices, licence texts and package contents.
 *
 * These checks read committed metadata and text only. They never run a binary, model, archive, installer or
 * package lifecycle, and they do not contact a network or host store.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const read = (path: string): string => readFileSync(join(root, path), "utf8")
const bytes = (path: string): Buffer => readFileSync(join(root, path))
const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex")
function gitBlobSha1(data: Buffer): string {
  const hash = createHash("sha1")
  hash.update(`blob ${data.length}\0`)
  hash.update(data)
  return hash.digest("hex")
}

interface PinManifest {
  readonly schemaVersion: number
  readonly upstream: { readonly repository: string; readonly commit: string; readonly license: string; readonly rustToolchain: string }
  readonly targets: Record<string, { readonly triple: string; readonly binary: string; readonly static: boolean }>
  readonly ocrModels: {
    readonly variant: string
    readonly license: string
    readonly baseUrl: string
    readonly files: ReadonlyArray<{ readonly model: string; readonly filename: string; readonly publishedName: string; readonly sha256: string }>
  }
}

interface CliTargetPin {
  readonly triple: string
  readonly static: boolean
  readonly manifestKey: string
  readonly archive: {
    readonly name: string
    readonly assetId: number
    readonly bytes: number
    readonly sha256: string
    readonly pinKind: string
    readonly format: string
    readonly tarUncompressedBytes: number
    readonly memberCount: number
    readonly licenseOrNoticeFiles: readonly string[]
  }
  readonly executable: {
    readonly path: string
    readonly mode: string
    readonly bytes: number
    readonly sha256: string
    readonly pinKind: string
    readonly format: string
    readonly arch: string
    readonly bits: number
    readonly endian: string
    readonly fileType: string
    readonly staticObserved: boolean
    readonly dynamicInterpreter: string | null
    readonly neededLibraries: readonly string[]
    readonly hasCodeSignature: boolean
  }
  readonly pluginNativeWorkflowBuilds: boolean
  readonly releaseAttached: boolean
}

interface OcrTargetPin {
  readonly model: string
  readonly filename: string
  readonly publishedName: string
  readonly sha256: string
  readonly bytes: number
  readonly url: string
  readonly kind: string
  readonly bytesProvenance: string
  readonly upstreamSource: string
  readonly upstreamSourceSha256: string
}

interface UpstreamSourcePin {
  readonly filename: string
  readonly manifestTarget: string
  readonly role: string
  readonly bytes: number
  readonly sha256: string
  readonly assetId: number
  readonly url: string
  readonly pinKind: string
  readonly retained: boolean
}

interface NativeAssetsPin {
  readonly schemaVersion: number
  readonly distribution: {
    readonly mode: string
    readonly pluginShipsBinaries: boolean
    readonly pluginShipsModels: boolean
    readonly releaseAttachesNativeAssets: boolean
    readonly releaseWorkflow: string
    readonly releaseAssets: readonly string[]
    readonly nativeWorkflow: {
      readonly workflow: string
      readonly artifactName: string
      readonly publishedToRelease: boolean
      readonly builtCliTargets: readonly string[]
      readonly unbuiltDeclaredTargets: readonly string[]
      readonly modelTargetCount: number
      readonly includesUpstreamOcrNotice: boolean
    }
  }
  readonly upstream: {
    readonly repository: string
    readonly version: string
    readonly tag: string
    readonly commit: string
    readonly tree: string
    readonly releaseId: number
    readonly releaseImmutable: boolean
    readonly tagType: string
    readonly license: string
    readonly rustToolchain: string
    readonly signingKey: {
      readonly path: string
      readonly gitBlobSha1: string
      readonly bytes: number
      readonly sha256: string
      readonly type: string
      readonly opensshFingerprint: string
    }
  }
  readonly identity: {
    readonly sourceRevision: {
      readonly repository: string
      readonly tag: string
      readonly commit: string
      readonly tree: string
      readonly ocrSourceRelease: {
        readonly tag: string
        readonly id: number
        readonly prerelease: boolean
        readonly immutable: boolean
        readonly tagCommit: string
        readonly targetCommitish: string
        readonly publishedAt: string
        readonly assetCount: number
        readonly sha256sums: { readonly file: string; readonly bytes: number; readonly sha256: string }
        readonly differsFromPinnedCommit: boolean
        readonly huggingFaceOriginalsContacted: boolean
        readonly mirrorClaim: string
      }
    }
    readonly manifests: {
      readonly pluginPin: { readonly path: string; readonly schemaVersion: number; readonly bytes: number; readonly sha256: string }
      readonly upstreamOcr: {
        readonly path: string
        readonly version: string
        readonly bytes: number
        readonly sha256: string
        readonly gitBlobSha1: string
        readonly rows: number
        readonly kinds: { readonly upstream: number; readonly fp16: number; readonly repo: number }
      }
      readonly upstreamCliRelease: {
        readonly file: string
        readonly schema: number
        readonly sequence: number
        readonly publishedAt: string
        readonly version: string
        readonly rolloutPercent: number
        readonly bytes: number
        readonly sha256: string
        readonly targetCount: number
        readonly requiredTargetKeys: readonly string[]
      }
    }
    readonly offlineVerification: {
      readonly darkline: {
        readonly kind: string
        readonly reportVersion: number
        readonly result: string
        readonly bytes: number
        readonly sha256: string
      }
      readonly cliSmoke: {
        readonly target: string
        readonly executableSha256: string
        readonly syntheticPdfInvocations: number
        readonly ocr: boolean
        readonly bytes: number
        readonly sha256: string
      }
      readonly ocr: {
        readonly kind: string
        readonly schemaVersion: number
        readonly allChecksOk: boolean
        readonly checkCount: number
        readonly targetSetSha256: string
        readonly verifierSha256: string
        readonly acquireScriptSha256: string
        readonly bytes: number
        readonly sha256: string
      }
    }
  }
  readonly cli: {
    readonly packaging: {
      readonly path: string
      readonly gitBlobSha1: string
      readonly bytes: number
      readonly sha256: string
      readonly archiveMemberPath: string
      readonly archiveMemberMode: string
      readonly archiveMemberCount: number
      readonly archiveLicenseOrNoticeFiles: readonly string[]
    }
    readonly signedSums: {
      readonly file: string
      readonly bytes: number
      readonly sha256: string
      readonly payloadEntries: number
      readonly rawSignature: { readonly file: string; readonly bytes: number; readonly sha256: string; readonly algorithm: string; readonly verified: boolean }
      readonly sshSignature: {
        readonly file: string
        readonly bytes: number
        readonly sha256: string
        readonly namespace: string
        readonly hashAlgorithm: string
        readonly verified: boolean
      }
      readonly signingKeyPath: string
    }
    readonly targets: Record<string, CliTargetPin>
  }
  readonly ocr: {
    readonly variant: string
    readonly license: string
    readonly baseUrl: string
    readonly targets: readonly OcrTargetPin[]
    readonly upstreamSources: readonly UpstreamSourcePin[]
    readonly notice: {
      readonly upstreamPath: string
      readonly pluginPath: string
      readonly bytes: number
      readonly sha256: string
      readonly gitBlobSha1: string
      readonly verbatim: boolean
      readonly immutable: boolean
      readonly addendumPath: string
      readonly addendumBytes: number
      readonly addendumSha256: string
      readonly noticeConversionCall: string
      readonly pinnedScriptConversionCall: string
      readonly omitsDisableShapeInfer: boolean
    }
    readonly conversion: {
      readonly reproduced: boolean
      readonly status: string
      readonly evidence: {
        readonly bytes: number
        readonly sha256: string
        readonly acquisitionSha256: string
        readonly wheelsSha256: string
        readonly recipeImplementationSha256: string
        readonly environment: string
        readonly models: number
        readonly runsPerModel: number
        readonly matchingRuns: number
        readonly identicalPublishedTargets: number
        readonly upstreamScriptExecuted: boolean
        readonly modelInference: boolean
      }
      readonly sourceWorkflow: { readonly path: string; readonly gitBlobSha1: string; readonly bytes: number; readonly sha256: string }
      readonly prepareScript: { readonly path: string; readonly gitBlobSha1: string; readonly bytes: number; readonly sha256: string }
      readonly publishScript: { readonly path: string; readonly gitBlobSha1: string; readonly bytes: number; readonly sha256: string }
      readonly toolchainPins: readonly string[]
      readonly functionCall: string
      readonly recipe: string
      readonly doubleConversionCheck: boolean
      readonly doubleConversionDescription: string
      readonly publishUrlTemplate: string
      readonly executed: boolean
      readonly upstreamSourceFilesRetained: boolean
      readonly huggingFaceOriginalsContacted: boolean
    }
  }
  readonly licenses: {
    readonly upstreamTexts: ReadonlyArray<{
      readonly spdx: string
      readonly upstreamPath: string
      readonly path: string
      readonly bytes: number
      readonly sha256: string
      readonly gitBlobSha1: string
      readonly verbatim: boolean
      readonly provenanceNote?: string
    }>
    readonly notIncluded: ReadonlyArray<{ readonly name: string; readonly reason: string }>
    readonly pluginNotices: ReadonlyArray<{ readonly path: string; readonly role: string; readonly bytes: number; readonly sha256: string }>
  }
  readonly limitations: readonly string[]
}

const native = JSON.parse(read("manifest/native-assets.json")) as NativeAssetsPin

test("the runtime pin manifest stays byte-identical to the offline-verified input", () => {
  const raw = bytes("manifest/darkline.json")
  assert.equal(raw.length, 3695)
  assert.equal(sha256(raw), "3de89de891679e94803ff8bb7da7bc6bbc7494acb0181d0d5c16fa53a20cb060")
  const pin = JSON.parse(raw.toString("utf8")) as PinManifest
  assert.equal(pin.schemaVersion, 1)
  assert.equal(pin.upstream.commit, "f6120199e37b985e54ac7d2f604cccb632c9f616")
  assert.equal(Object.keys(pin.targets).length, 4)
  assert.equal(pin.ocrModels.files.length, 12)
  assert.equal(native.schemaVersion, 1)
  assert.equal(native.identity.manifests.pluginPin.path, "manifest/darkline.json")
  assert.equal(native.identity.manifests.pluginPin.schemaVersion, pin.schemaVersion)
  assert.equal(native.identity.manifests.pluginPin.bytes, raw.length)
  assert.equal(native.identity.manifests.pluginPin.sha256, sha256(raw))
  assert.deepEqual(Object.keys(native.cli.targets).sort(), Object.keys(pin.targets).sort())
  for (const [target, value] of Object.entries(native.cli.targets)) {
    const pinned = pin.targets[target]
    assert.ok(pinned !== undefined, `native asset pin names unknown target ${target}`)
    assert.equal(value.triple, pinned.triple)
    assert.equal(value.static, pinned.static)
    assert.equal(value.executable.path, pinned.binary)
  }
  const nativeFiles = native.ocr.targets.map((file) => `${file.model}\t${file.filename}\t${file.publishedName}\t${file.sha256}`).sort()
  const pinFiles = pin.ocrModels.files.map((file) => `${file.model}\t${file.filename}\t${file.publishedName}\t${file.sha256}`).sort()
  assert.deepEqual(nativeFiles, pinFiles)
})

test("native asset identities, pins and conversion metadata match verified offline evidence", () => {
  assert.equal(native.distribution.mode, "host-supplied")
  assert.equal(native.distribution.pluginShipsBinaries, false)
  assert.equal(native.distribution.pluginShipsModels, false)
  assert.equal(native.distribution.releaseAttachesNativeAssets, false)
  assert.equal(native.distribution.releaseWorkflow, ".github/workflows/release.yml")
  assert.deepEqual(native.distribution.nativeWorkflow.builtCliTargets, ["linux-x64-musl", "linux-arm64-musl"])
  assert.deepEqual(native.distribution.nativeWorkflow.unbuiltDeclaredTargets, ["darwin-arm64", "darwin-x64"])
  assert.equal(native.distribution.nativeWorkflow.publishedToRelease, false)
  assert.equal(native.distribution.nativeWorkflow.modelTargetCount, 12)
  assert.equal(native.distribution.nativeWorkflow.includesUpstreamOcrNotice, false)

  assert.equal(native.upstream.repository, "anomalyco/darkline")
  assert.equal(native.upstream.version, "1.9.14")
  assert.equal(native.upstream.tag, "v1.9.14")
  assert.equal(native.upstream.commit, "f6120199e37b985e54ac7d2f604cccb632c9f616")
  assert.equal(native.upstream.tree, "29e81c2ee09eba1387a9bbf740f0fff1f1d1b868")
  assert.equal(native.upstream.releaseId, 504661055)
  assert.equal(native.upstream.releaseImmutable, false)
  assert.equal(native.upstream.tagType, "lightweight")
  assert.equal(native.upstream.license, "MIT OR Apache-2.0")
  assert.equal(native.upstream.rustToolchain, "1.99.1")
  assert.equal(native.upstream.signingKey.path, ".github/release/signing.pub")
  assert.equal(native.upstream.signingKey.gitBlobSha1, "fb3f87f2c89b2afc95f169535edd6a1a7807811b")
  assert.equal(native.upstream.signingKey.bytes, 113)
  assert.equal(native.upstream.signingKey.sha256, "72a7f6f1fc75173fad538d96799c0cc788f9b020c9f3ab6d0fb5b55eda9347e9")
  assert.equal(native.upstream.signingKey.opensshFingerprint, "SHA256:SF7/UhdEieZA4cy8qN537TI2H9LbORIloa5xK89sRkM")

  const ocrRelease = native.identity.sourceRevision.ocrSourceRelease
  assert.equal(ocrRelease.tag, "ocr-models-source-1.0.0")
  assert.equal(ocrRelease.id, 474530345)
  assert.equal(ocrRelease.prerelease, true)
  assert.equal(ocrRelease.immutable, false)
  assert.equal(ocrRelease.tagCommit, "850a34c2ca0e7e6ec298aa4c52d5a40943d551c3")
  assert.equal(ocrRelease.targetCommitish, "850a34c2ca0e7e6ec298aa4c52d5a40943d551c3")
  assert.equal(ocrRelease.differsFromPinnedCommit, true)
  assert.equal(ocrRelease.assetCount, 13)
  assert.equal(ocrRelease.sha256sums.bytes, 1092)
  assert.equal(ocrRelease.sha256sums.sha256, "ce542a4f597c518d0046ffb8fc00cd2a8cb0f2aaf15446611ef4230574e7c0f8")
  assert.equal(ocrRelease.huggingFaceOriginalsContacted, false)
  assert.ok(ocrRelease.mirrorClaim.includes("not independently checked"))

  assert.equal(native.identity.manifests.upstreamOcr.version, "1.0.0")
  assert.equal(native.identity.manifests.upstreamOcr.bytes, 5863)
  assert.equal(native.identity.manifests.upstreamOcr.sha256, "67b9314f5a4758723547f8ef87ee1b67d786bb208d11032a1e05b530cb8adc60")
  assert.equal(native.identity.manifests.upstreamOcr.gitBlobSha1, "fdcf5ca6e6b6881762e48f1c2e401e09ac5f5ab7")
  assert.equal(native.identity.manifests.upstreamOcr.rows, 19)
  assert.deepEqual(native.identity.manifests.upstreamOcr.kinds, { upstream: 12, fp16: 6, repo: 1 })
  assert.equal(native.identity.manifests.upstreamCliRelease.bytes, 4006)
  assert.equal(native.identity.manifests.upstreamCliRelease.sha256, "589b308c5d5466b86a43356901e6c8d9dde4aeb6ab12edb55d916c38e20e05c2")
  assert.equal(native.identity.manifests.upstreamCliRelease.sequence, 68)
  assert.equal(native.identity.manifests.upstreamCliRelease.targetCount, 13)
  assert.deepEqual(native.identity.manifests.upstreamCliRelease.requiredTargetKeys, ["darwin-arm64", "darwin-x64", "linux-arm64-musl", "linux-x64-musl"])

  assert.equal(native.identity.offlineVerification.darkline.bytes, 8680)
  assert.equal(native.identity.offlineVerification.darkline.sha256, "d63726781f24a95b0b2bf624a5676eac94f9784409626e8add4dee463b9158f1")
  assert.equal(native.identity.offlineVerification.darkline.result, "pass")
  assert.equal(native.identity.offlineVerification.ocr.bytes, 47161)
  assert.equal(native.identity.offlineVerification.ocr.sha256, "ad23e2283a94d4fd89c9a9b790d274055880a49ba38b54d64f05109066d1c1e1")
  assert.equal(native.identity.offlineVerification.ocr.allChecksOk, true)
  assert.equal(native.identity.offlineVerification.ocr.checkCount, 17)
  assert.equal(native.identity.offlineVerification.ocr.targetSetSha256, "819793eeff1708247b8d5fd0e8db81c72d9dbe67ce21c6caaf8953205dcdbbb6")
  assert.equal(native.identity.offlineVerification.ocr.verifierSha256, "597a9bb8590d388438b770bb9b834f89f7066d78d6b92916ceebb9a4a8db2959")
  assert.equal(native.identity.offlineVerification.ocr.acquireScriptSha256, "7b0ebce1c52b74e962e6191b3cda6df1e9a352d825d6ad55ffdb6b4f092e9fca")

  assert.equal(native.cli.packaging.path, "scripts/package-cli.sh")
  assert.equal(native.cli.packaging.gitBlobSha1, "47e258c3efb918be992f8588c667fb692a8937f3")
  assert.equal(native.cli.packaging.bytes, 2040)
  assert.equal(native.cli.packaging.sha256, "ffcf8061cbcc2b5ba21ac8783f49109f947ab08866272afbfa612e324418560b")
  assert.equal(native.cli.packaging.archiveMemberCount, 1)
  assert.deepEqual(native.cli.packaging.archiveLicenseOrNoticeFiles, [])
  assert.equal(native.cli.signedSums.bytes, 2187)
  assert.equal(native.cli.signedSums.sha256, "bd53d9842dc988553a201324031cb537e1ffbdc158c33822b76ddf39131f8fc4")
  assert.equal(native.cli.signedSums.rawSignature.bytes, 64)
  assert.equal(native.cli.signedSums.rawSignature.sha256, "67058ff147f4eab74a63e8f98a371882e706fb25fba1949b1b41c46b37d018ff")
  assert.equal(native.cli.signedSums.sshSignature.bytes, 310)
  assert.equal(native.cli.signedSums.sshSignature.sha256, "a236a113bd4fcc1593ed3c97642c18620f8c034f7ba11d790174bee64de12ae3")
  assert.equal(native.cli.signedSums.sshSignature.namespace, "anomaly.darkline")

  const expectedCli = {
    "linux-x64-musl": {
      archiveBytes: 32840635,
      archiveSha: "6717e210654e20b2afa94e0b584c802fc28212c37b91e5fb93ce77246717517e",
      executableBytes: 85528248,
      executableSha: "8681a046da1de3dbfd5d2f0093bd78fa3850f0621ae74967e1f868d2ab98f073",
      format: "ELF",
      arch: "x86_64",
      static: true,
      built: true,
    },
    "linux-arm64-musl": {
      archiveBytes: 30345236,
      archiveSha: "9b3c8012c5a1e322dfc77da079cfee934ec70860c991e7f50f86f278c501ec99",
      executableBytes: 75591568,
      executableSha: "c7c0f0d4500b94e48b20b838491b0660619d01a586f562d32f2cf6864a26e0f6",
      format: "ELF",
      arch: "arm64",
      static: true,
      built: true,
    },
    "darwin-arm64": {
      archiveBytes: 27493589,
      archiveSha: "efd683e5f8f800ec13fcee78535186297a24a0ab37b04df00e4b6a3730a753ad",
      executableBytes: 69497168,
      executableSha: "a309b3c10428f558791cf3874282e9c7f8351c62b1b93bf24a85f29cf78d65a4",
      format: "Mach-O",
      arch: "arm64",
      static: false,
      built: false,
    },
    "darwin-x64": {
      archiveBytes: 30959576,
      archiveSha: "1367dde5941bce74ded0436c122572c849b7fd311572f197df064ddb749583e4",
      executableBytes: 78765696,
      executableSha: "7c5033cc00f1481b87914eeb7a84aea3c434e292eee6ab8178d1afe3e11661c8",
      format: "Mach-O",
      arch: "x86_64",
      static: false,
      built: false,
    },
  } as const
  assert.deepEqual(Object.keys(native.cli.targets).sort(), Object.keys(expectedCli).sort())
  let archiveBytes = 0
  for (const [target, expected] of Object.entries(expectedCli)) {
    const value = native.cli.targets[target]
    assert.ok(value !== undefined, `missing CLI target ${target}`)
    assert.equal(value.archive.name, `darkline-1.9.14-${target}.tar.gz`)
    assert.equal(value.archive.bytes, expected.archiveBytes)
    assert.equal(value.archive.sha256, expected.archiveSha)
    assert.equal(value.archive.pinKind, "upstream-release-asset-and-signed-sha256sums")
    assert.equal(value.archive.memberCount, 1)
    assert.deepEqual(value.archive.licenseOrNoticeFiles, [])
    assert.equal(value.executable.path, "darkline")
    assert.equal(value.executable.mode, "0755")
    assert.equal(value.executable.bytes, expected.executableBytes)
    assert.equal(value.executable.sha256, expected.executableSha)
    assert.equal(value.executable.pinKind, "observation-not-separately-published-upstream")
    assert.equal(value.executable.format, expected.format)
    assert.equal(value.executable.arch, expected.arch)
    assert.equal(value.executable.staticObserved, expected.static)
    assert.equal(value.executable.staticObserved, value.static)
    assert.equal(value.pluginNativeWorkflowBuilds, expected.built)
    assert.equal(value.releaseAttached, false)
    archiveBytes += value.archive.bytes
  }
  assert.equal(archiveBytes, 121639036)

  assert.equal(native.ocr.variant, "fp16")
  assert.equal(native.ocr.license, "Apache-2.0")
  assert.equal(native.ocr.baseUrl, "https://anoma.ly/release/darkline/files")
  assert.equal(native.ocr.targets.length, 12)
  assert.equal(native.ocr.upstreamSources.length, 12)
  let targetBytes = 0
  for (const target of native.ocr.targets) {
    assert.match(target.sha256, /^[0-9a-f]{64}$/)
    assert.match(target.upstreamSourceSha256, /^[0-9a-f]{64}$/)
    assert.ok(target.filename === "inference.onnx" || target.filename === "inference.yml")
    assert.equal(target.kind, target.filename === "inference.onnx" ? "fp16" : "upstream")
    assert.equal(target.url, `${native.ocr.baseUrl}/${target.sha256}/${target.publishedName}`)
    assert.equal(target.bytesProvenance, target.filename === "inference.onnx" ? "measured-only" : "measured-and-release-metadata")
    if (target.kind === "upstream") assert.equal(target.upstreamSourceSha256, target.sha256)
    targetBytes += target.bytes
  }
  assert.equal(targetBytes, 26451967)
  const sortedTargets = [...native.ocr.targets].sort((left, right) => {
    if (left.model !== right.model) return left.model < right.model ? -1 : 1
    return left.filename < right.filename ? -1 : left.filename > right.filename ? 1 : 0
  })
  const targetSetSha = sha256(sortedTargets.map((target) => `${target.model}/${target.filename}\t${target.bytes}\t${target.sha256}\n`).join(""))
  assert.equal(targetSetSha, native.identity.offlineVerification.ocr.targetSetSha256)

  const sources = new Map(native.ocr.upstreamSources.map((source) => [source.filename, source]))
  assert.equal(sources.size, 12)
  let sourceBytes = 0
  for (const source of native.ocr.upstreamSources) {
    assert.equal(source.retained, true)
    assert.equal(source.pinKind, "upstream-release-manifest-and-release-asset-digest")
    assert.equal(source.url, `https://github.com/anomalyco/darkline/releases/download/ocr-models-source-1.0.0/${source.filename}`)
    assert.equal(source.role, source.filename.endsWith(".onnx") ? "fp32-onnx-source" : "shared-yaml")
    sourceBytes += source.bytes
  }
  assert.equal(sourceBytes, 52284984)
  for (const target of native.ocr.targets) {
    const source = sources.get(target.upstreamSource)
    assert.ok(source !== undefined, `target ${target.model}/${target.filename} has no upstream source pin`)
    assert.equal(source.sha256, target.upstreamSourceSha256)
  }

  assert.equal(native.ocr.notice.immutable, true)
  assert.equal(native.ocr.notice.verbatim, true)
  assert.equal(native.ocr.notice.bytes, 1729)
  assert.equal(native.ocr.notice.sha256, "e7d7665077d905f73aedbf7ef268e06a445056a70d74f1613023dc370cb1d94e")
  assert.equal(native.ocr.notice.gitBlobSha1, "5fc887ec518bcdabd945c5339fedaa9a40ccc296")
  assert.equal(native.ocr.notice.omitsDisableShapeInfer, true)
  assert.equal(native.ocr.notice.noticeConversionCall, "convert_float_to_float16(keep_io_types=True)")
  assert.equal(native.ocr.notice.pinnedScriptConversionCall, "float16.convert_float_to_float16(model, keep_io_types=True, disable_shape_infer=True)")
  assert.equal(native.ocr.conversion.reproduced, true)
  assert.equal(native.ocr.conversion.status, "reproduced offline from the pinned prerelease inputs")
  assert.equal(native.ocr.conversion.executed, true)
  assert.equal(native.ocr.conversion.upstreamSourceFilesRetained, true)
  assert.equal(native.ocr.conversion.huggingFaceOriginalsContacted, false)
  assert.equal(native.ocr.conversion.doubleConversionCheck, true)
  assert.deepEqual(native.ocr.conversion.toolchainPins, [
    "onnx==1.23.2",
    "onnxconverter-common==1.16.0",
    "numpy==2.5.5",
    "protobuf==7.36.2",
    "ml-dtypes==0.7.0",
    "packaging==26.4",
    "typing-extensions==4.16.0",
  ])
  assert.equal(native.ocr.conversion.functionCall, "float16.convert_float_to_float16(model, keep_io_types=True, disable_shape_infer=True)")
  assert.equal(
    native.ocr.conversion.recipe,
    "onnx.save(float16.convert_float_to_float16(model, keep_io_types=True, disable_shape_infer=True), sys.argv[2])",
  )
  assert.equal(native.ocr.conversion.prepareScript.path, ".github/release/prepare-models.sh")
  assert.equal(native.ocr.conversion.prepareScript.gitBlobSha1, "04139dd53d1270b405294b645b392f8e37bf4d4c")
  assert.equal(native.ocr.conversion.prepareScript.bytes, 8497)
  assert.equal(native.ocr.conversion.prepareScript.sha256, "6a08841475a67c34eb06178e4e653b9f963b5cc54380b299d275d43ba527e2ee")
  assert.equal(native.ocr.conversion.sourceWorkflow.gitBlobSha1, "63cde598343afa739b5d4ab9e2220d791cc3f072")
  assert.equal(native.ocr.conversion.sourceWorkflow.bytes, 13034)
  assert.equal(native.ocr.conversion.publishScript.gitBlobSha1, "e15c13fdc8ef7cd8c4d8386076f0a1b7e499baab")
  assert.equal(native.ocr.conversion.publishScript.bytes, 5457)
})

test("the offline conversion and CLI smoke evidence cover the exact targets", () => {
  const release = bytes("test/evidence/darkline.json")
  assert.equal(sha256(release), native.identity.offlineVerification.darkline.sha256)
  assert.deepEqual(JSON.parse(release.toString("utf8")).cli, native.cli)
  const smoke = native.identity.offlineVerification.cliSmoke
  const run = bytes("test/evidence/cli-smoke.json")
  assert.equal(sha256(run), smoke.sha256)
  const recorded = JSON.parse(run.toString("utf8"))
  assert.equal(recorded.checks.length, smoke.syntheticPdfInvocations)
  assert.equal(recorded.executable, smoke.executableSha256)
  assert.equal(recorded.result, "pass")
  assert.equal(smoke.target, "linux-x64-musl")
  assert.equal(smoke.executableSha256, native.cli.targets[smoke.target]?.executable.sha256)
  assert.equal(smoke.syntheticPdfInvocations, 55)
  assert.equal(smoke.ocr, true)
  assert.equal(smoke.bytes, 9182)
  assert.equal(smoke.sha256, "8e55a5959c886c8e3d08aa82eb3f2197474af19759f6b90ac741f49540e1b7cd")
  const evidence = native.ocr.conversion.evidence
  assert.equal(evidence.bytes, 88148)
  assert.equal(evidence.sha256, "21fde22e31ef336371de2f1b6f462b210d2fe9fa4b67197331309ccf27801a1c")
  assert.equal(evidence.acquisitionSha256, "0d8722a3ddb7a030c77edc7b549121eca31c5c996a58479e1e64deb78ce6bfbd")
  assert.equal(evidence.wheelsSha256, "72ae3f3fe7d3bb6f59bc1bd6eda3960e6710fe72e1291cc4021f380e79748ee4")
  assert.equal(evidence.recipeImplementationSha256, "048ab99ad1a069d71bcb80d35d2c6905d3901f46257af63ae6bfb548a1bd5e90")
  assert.equal(evidence.environment, "CPython 3.12.3, Linux x86_64 with glibc")
  assert.equal(evidence.models, 6)
  assert.equal(evidence.models, native.ocr.upstreamSources.filter((source) => source.role === "fp32-onnx-source").length)
  assert.equal(evidence.models, new Set(native.ocr.targets.filter((file) => file.filename === "inference.onnx").map((file) => file.model)).size)
  assert.equal(evidence.runsPerModel, 2)
  assert.equal(evidence.matchingRuns, evidence.models * evidence.runsPerModel)
  assert.equal(evidence.identicalPublishedTargets, evidence.models)
  assert.equal(evidence.upstreamScriptExecuted, false)
  assert.equal(evidence.modelInference, false)
})

test("notices and licence texts are verbatim, pinned and corrected by a separate addendum", () => {
  const noticeBytes = bytes(native.ocr.notice.pluginPath)
  assert.equal(noticeBytes.length, native.ocr.notice.bytes)
  assert.equal(sha256(noticeBytes), native.ocr.notice.sha256)
  assert.equal(gitBlobSha1(noticeBytes), native.ocr.notice.gitBlobSha1)
  const noticeText = noticeBytes.toString("utf8")
  assert.ok(noticeText.includes(native.ocr.notice.noticeConversionCall))
  assert.equal(noticeText.includes("disable_shape_infer=True"), false, "the upstream notice must stay verbatim")
  assert.equal(noticeText.includes("onnx.save"), false)

  const addendumBytes = bytes(native.ocr.notice.addendumPath)
  assert.equal(addendumBytes.length, native.ocr.notice.addendumBytes)
  assert.equal(sha256(addendumBytes), native.ocr.notice.addendumSha256)
  const addendumText = addendumBytes.toString("utf8")
  assert.ok(addendumText.includes(native.ocr.conversion.functionCall))
  assert.ok(addendumText.includes(native.ocr.notice.noticeConversionCall))
  assert.ok(addendumText.includes("must not be edited"))
  assert.ok(addendumText.includes(native.ocr.conversion.evidence.sha256))
  assert.ok(addendumText.includes("reproduced all six FP16 models offline"))
  for (const pin of native.ocr.conversion.toolchainPins) assert.ok(addendumText.includes(pin), `addendum omits ${pin}`)

  assert.equal(native.licenses.upstreamTexts.length, 2)
  for (const licence of native.licenses.upstreamTexts) {
    const data = bytes(licence.path)
    assert.equal(data.length, licence.bytes)
    assert.equal(sha256(data), licence.sha256)
    assert.equal(gitBlobSha1(data), licence.gitBlobSha1)
    assert.equal(licence.verbatim, true)
  }
  assert.equal(sha256(bytes("licenses/darkline-LICENSE-MIT.txt")), "b1fe69afe2f6fe0884efc8936dab69bbdf3a319b3828a965ee1304fbd6a60021")
  assert.equal(sha256(bytes("licenses/darkline-LICENSE-APACHE.txt")), "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30")
  assert.ok(read("licenses/darkline-LICENSE-MIT.txt").startsWith("MIT License\n"))
  assert.ok(read("licenses/darkline-LICENSE-APACHE.txt").includes("Version 2.0, January 2004"))
  for (const notice of native.licenses.pluginNotices) {
    const data = bytes(notice.path)
    assert.equal(data.length, notice.bytes)
    assert.equal(sha256(data), notice.sha256)
  }
  assert.ok(native.licenses.notIncluded.some((item) => /Open Font License|Liberation/.test(item.name)))
  assert.ok(native.licenses.notIncluded.every((item) => item.reason.length > 0))
})

test("the package list carries the pins, notices and licence texts and no native binary or model", () => {
  const pkg = JSON.parse(read("package.json")) as { readonly files?: unknown }
  assert.ok(Array.isArray(pkg.files))
  for (const entry of ["manifest", "licenses", "THIRD-PARTY-NOTICES.md", "NOTICE", "LICENSE"]) {
    assert.ok(pkg.files.includes(entry), `package.json files omits ${entry}`)
  }
  const checkPack = read("scripts/check-pack.mjs")
  const expectedBlock = /const expected = \[([\s\S]*?)\]\.sort\(\)/.exec(checkPack)?.[1] ?? ""
  assert.ok(expectedBlock.length > 0, "check-pack.mjs has no expected file list")
  assert.doesNotMatch(expectedBlock, /\.(?:onnx|tar\.gz|tgz|exe)$/)
  assert.doesNotMatch(expectedBlock, /"darkline"/)
  for (const directory of ["licenses", "manifest"]) {
    for (const name of readdirSync(join(root, directory))) {
      const file = `${directory}/${name}`
      if (!statSync(join(root, file)).isFile()) continue
      assert.ok(expectedBlock.includes(`"${file}"`), `check-pack.mjs omits packaged ${file}`)
    }
  }
  for (const file of ["licenses/paddleocr-NOTICE.txt", "licenses/paddleocr-NOTICE-ADDENDUM.md", "THIRD-PARTY-NOTICES.md", "manifest/native-assets.json"]) {
    assert.ok(expectedBlock.includes(`"${file}"`), `check-pack.mjs omits ${file}`)
  }
  assert.equal(native.distribution.pluginShipsBinaries, false)
  assert.equal(native.distribution.pluginShipsModels, false)
  assert.equal(native.distribution.releaseAttachesNativeAssets, false)
})

test("documentation states the host-supplied boundary and mirrors the pinned notices and pins", () => {
  const third = read("THIRD-PARTY-NOTICES.md")
  const flat = (path: string): string => read(path).replace(/\s+/g, " ")
  const readme = flat("README.md")
  const install = flat("docs/getting-started/installation.md")
  const release = flat("docs/development/release.md")
  const ci = flat("docs/development/ci.md")
  const security = flat("docs/security.md")

  assert.match(readme, /host-supplied/i)
  assert.match(readme, /no `darkline` binary/i)
  assert.match(readme, /no OCR model/i)
  assert.match(readme, /manifest\/native-assets\.json/)
  assert.match(install, /contains no `darkline` binary/i)
  assert.match(install, /no OCR model/i)
  assert.match(install, /manifest\/native-assets\.json/)
  assert.match(release, /attaches only the packed plugin tarball, `conformance\.json` and `SHA256SUMS`/i)
  assert.match(release, /no Darkline CLI archive or binary and no OCR model/i)
  assert.match(ci, /not attached to the plugin GitHub Release/i)
  assert.match(ci, /Darwin targets declared in the manifest are not built/i)
  assert.match(security, /host-supplied/i)

  for (const snippet of [
    native.upstream.commit,
    native.upstream.tree,
    native.ocr.notice.sha256,
    native.ocr.notice.addendumSha256,
    native.ocr.conversion.evidence.sha256,
    native.identity.offlineVerification.cliSmoke.sha256,
    native.identity.manifests.upstreamOcr.sha256,
    native.ocr.conversion.functionCall,
    ...native.ocr.conversion.toolchainPins,
  ]) {
    assert.ok(third.includes(snippet), `THIRD-PARTY-NOTICES.md omits pinned value ${snippet}`)
  }
  for (const [target, pin] of Object.entries(native.cli.targets)) {
    assert.ok(third.includes(target), `THIRD-PARTY-NOTICES.md omits target ${target}`)
    assert.ok(third.includes(pin.archive.name), `THIRD-PARTY-NOTICES.md omits ${pin.archive.name}`)
    assert.ok(third.includes(pin.archive.sha256), `THIRD-PARTY-NOTICES.md omits archive digest for ${target}`)
    assert.ok(third.includes(pin.executable.sha256), `THIRD-PARTY-NOTICES.md omits executable digest for ${target}`)
  }
  for (const target of native.ocr.targets) {
    assert.ok(third.includes(target.model), `THIRD-PARTY-NOTICES.md omits model ${target.model}`)
    assert.ok(third.includes(target.sha256), `THIRD-PARTY-NOTICES.md omits target digest ${target.sha256}`)
    assert.ok(third.includes(target.upstreamSourceSha256), `THIRD-PARTY-NOTICES.md omits upstream digest ${target.upstreamSourceSha256}`)
  }
  for (const licence of native.licenses.upstreamTexts) {
    assert.ok(third.includes(licence.path), `THIRD-PARTY-NOTICES.md omits ${licence.path}`)
    assert.ok(third.includes(licence.sha256), `THIRD-PARTY-NOTICES.md omits digest for ${licence.path}`)
  }
  assert.ok(third.includes("paddleocr-NOTICE-ADDENDUM.md"))
  assert.match(third, /not invented|not included/i)

  for (const [file, text] of [
    ["THIRD-PARTY-NOTICES.md", third],
    ["licenses/paddleocr-NOTICE-ADDENDUM.md", read("licenses/paddleocr-NOTICE-ADDENDUM.md")],
  ] as const) {
    const stripped = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "")
    for (const match of stripped.matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = match[1] ?? ""
      if (/^(?:https?:|mailto:|#)/.test(link)) continue
      const path = link.split("#")[0] ?? ""
      if (path === "") continue
      assert.ok(existsSync(join(dirname(join(root, file)), path)), `${file} links to ${link}, which does not exist`)
    }
  }
  assert.ok(native.limitations.some((line) => /FP16 conversion was reproduced for the retained prerelease inputs and pinned toolchain only/.test(line)))
  assert.ok(native.limitations.some((line) => /Hugging Face originals were not contacted/.test(line)))
  assert.ok(native.limitations.some((line) => /not a legal compliance determination/.test(line)))
})
