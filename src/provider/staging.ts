/**
 * Staged commits: a write runs in a private work directory inside the workspace, then validated outputs are installed
 * with backups and rollback. User-visible files are not created or replaced until every staged output is checked, and
 * a failure before or during install leaves the previous workspace unchanged where it can be restored confidently.
 */
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, statfsSync, unlinkSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { confineOutputFile, createOwnedWorkDir, type ConfinedPath, type OwnedWorkDir, type Workspace } from "../confine.ts"
import {
  assertSafeFilename,
  hashFile,
  MAX_OUTPUT_FILES,
  planInvalid,
  preciseMetadata,
  preciseMetadataMatches,
  preciseSnapshotFile,
  snapshotFile,
  verifyReview,
  verifyReviewedInputs,
  type FileSnapshot,
  type PlannedOutput,
  type PreciseFileSnapshot,
  type PreciseMetadata,
} from "../validation.ts"
import type { PlanReview } from "./types.ts"

/** How often a running command's staged files are measured. */
const STAGE_CHECK_MS = 100

export interface StageLimits {
  readonly maxStagedBytes: number
  readonly timeoutMs: number
}

/** Reports available unprivileged bytes on the filesystem holding `path`, or `undefined` if unsupported. */
export type FreeSpaceProbe = (path: string) => bigint | undefined

function defaultFreeSpace(path: string): bigint | undefined {
  try {
    const stat = statfsSync(path)
    return BigInt(stat.bavail) * BigInt(stat.bsize)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOSYS" || code === "EOPNOTSUPP" || code === "ENOTSUP") return undefined
    throw error
  }
}

export interface StagedFile {
  readonly absolute: string
  readonly relative: string
  readonly size: number
}

export interface FinalMapping {
  /** Absolute staged file to install. */
  readonly staged: string
  /** Workspace-relative final destination. */
  readonly finalRelative: string
}

/** Deterministic observation seam for synthetic interleaving tests; production callers leave it undefined. */
export type CommitStageObserver = (
  step:
    | "before-backup"
    | "before-backup-rename"
    | "after-backup"
    | "before-install"
    | "after-install"
    | "before-complete"
    | "after-final-installed-check"
    | "after-final-backup-check"
    | "after-quarantine-verified"
    | "during-cleanup-drift-scan"
    | "after-cleanup-unlink",
  relative: string,
) => void

function uncertain(
  what: string,
  next = "Do not retry automatically; inspect the workspace and any retained .pdf-plugin-work-* directory for preserved previous or third-party files, restore them manually if needed, then preview again.",
): SourceError {
  return new SourceError({ code: "UNAVAILABLE", what: `The commit outcome is uncertain: ${what}`, next })
}

function failed(what: string, next: string): SourceError {
  return new SourceError({ code: "UNAVAILABLE", what, next })
}

/** One staged write transaction. */
export class CommitStage {
  readonly directory: OwnedWorkDir
  private readonly workspace: Workspace
  private readonly limits: StageLimits
  private readonly review: PlanReview | undefined
  private readonly inputs: readonly { readonly confined: ConfinedPath; readonly size: number; readonly sha256: string }[]
  private readonly startedAt: number
  private readonly observer: CommitStageObserver | undefined
  private readonly availableBytes: bigint | undefined
  private readonly knownFiles = new Set<string>()
  private readonly knownDirs = new Set<string>()
  private readonly outputRoots = new Set<string>()
  private readonly guards = new Map<string, PreciseMetadata>()
  private committedInstalled: readonly { readonly path: string; readonly relative: string; readonly snapshot: PreciseFileSnapshot }[] | undefined
  private sawUserMutation = false
  private retainStage = false
  private stagedFileCount = 0
  private stagedBytes = 0

  constructor(
    workspace: Workspace,
    limits: StageLimits,
    inputs: readonly ConfinedPath[],
    review?: PlanReview | undefined,
    observer?: CommitStageObserver | undefined,
    freeSpace: FreeSpaceProbe = defaultFreeSpace,
  ) {
    this.workspace = workspace
    this.limits = limits
    this.review = review
    this.observer = observer
    this.startedAt = Date.now()
    this.directory = createOwnedWorkDir(workspace)
    this.knownDirs.add(this.directory.absolute)
    try {
      verifyReviewedInputs(review, inputs)
      this.inputs = inputs.map((confined) => {
        const digest = hashFile(confined.absolute)
        return { confined, ...digest }
      })
      const requiredBytes = this.inputs.reduce((sum, input) => sum + BigInt(input.size), 0n)
      const freeBytes = freeSpace(this.directory.absolute)
      this.availableBytes = freeBytes
      if (freeBytes !== undefined && (freeBytes <= 0n || freeBytes < requiredBytes)) {
        throw new SourceError({
          code: "TOO_LARGE",
          what: `The workspace disk has ${freeBytes} bytes free, less than the ${requiredBytes} bytes required for the input files`,
          next: "Free disk space in the workspace or work on a smaller file, then preview again.",
        })
      }
    } catch (error) {
      try {
        this.cleanup()
      } catch {
        // Keep the original constructor error; the empty private directory is harmless if it cannot be removed.
      }
      throw error
    }
  }

  /** A private child directory inside the stage, named by the provider. */
  subdir(name: string): string {
    if (!/^[a-z0-9-]+$/u.test(name)) throw failed(`Invalid stage subdirectory "${name}"`, "Fix the provider storage name.")
    const absolute = join(this.directory.absolute, name)
    mkdirSync(absolute, { recursive: true })
    this.knownDirs.add(absolute)
    if (name !== "backup" && name !== "quarantine") this.outputRoots.add(absolute)
    return absolute
  }

  /** Remaining time budget for staging checks and install. */
  private checkDeadline(): void {
    if (Date.now() - this.startedAt > this.limits.timeoutMs) {
      throw failed("The commit exceeded its time budget before installing outputs", "Narrow the request or raise timeoutMs in plugin options, then preview again.")
    }
  }

  /** Refuse staged files that pass the file limits or would use more than nine tenths of the space free at the start. */
  private checkStagedSize(): void {
    let bytes = 0n
    let files = 0
    const walk = (at: string): void => {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const absolute = join(at, entry.name)
        const stat = lstatSync(absolute, { throwIfNoEntry: false })
        if (stat?.isDirectory() === true) walk(absolute)
        else if (stat !== undefined) {
          files += 1
          bytes += BigInt(stat.size)
        }
      }
    }
    for (const root of this.outputRoots) walk(root)
    const spare = this.availableBytes === undefined ? undefined : (this.availableBytes * 9n) / 10n
    const max = BigInt(this.limits.maxStagedBytes)
    const limit = spare !== undefined && spare < max ? spare : max
    if (bytes <= limit && files <= MAX_OUTPUT_FILES) return
    throw new SourceError({
      code: "TOO_LARGE",
      what: `darkline wrote ${files} files with ${bytes} bytes, over the limit of ${MAX_OUTPUT_FILES} files or ${limit} bytes, so nothing was kept`,
      next: "Narrow the page selection, lower the resolution or free disk space, then preview again.",
    })
  }

  /** Run one darkline command and stop it while it still runs when its files pass the limits. */
  async guard<T>(signal: AbortSignal | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const stop = new AbortController()
    let over: unknown
    const timer = setInterval(() => {
      try {
        this.checkStagedSize()
      } catch (error) {
        over ??= error
        stop.abort()
      }
    }, STAGE_CHECK_MS)
    try {
      const result = await work(signal === undefined ? stop.signal : AbortSignal.any([signal, stop.signal]))
      this.checkStagedSize()
      return result
    } catch (error) {
      throw over ?? error
    } finally {
      clearInterval(timer)
    }
  }

  /**
   * Collect regular staged files under a stage directory, rejecting symlinks, unsafe names, too many files and too
   * many bytes.
   */
  collect(root: string): StagedFile[] {
    if (!existsSync(root)) return []
    const rootStat = lstatSync(root)
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw failed("A staged output directory is not a real directory", "Check the darkline binary and preview again.")
    }
    const files: StagedFile[] = []
    const walk = (at: string): void => {
      this.checkDeadline()
      this.knownDirs.add(at)
      for (const entry of readdirSync(at, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
        const absolute = join(at, entry.name)
        const stat = lstatSync(absolute)
        if (stat.isSymbolicLink()) {
          throw failed("darkline wrote a symbolic link into the staging directory", "Check the darkline binary and preview again.")
        }
        if (stat.isDirectory()) {
          assertSafeFilename(entry.name, "A staged folder name")
          walk(absolute)
          continue
        }
        if (!stat.isFile()) {
          throw failed("darkline wrote a non-regular file into the staging directory", "Check the darkline binary and preview again.")
        }
        assertSafeFilename(entry.name, "A staged output filename")
        const rel = relative(root, absolute).split(sep).join("/")
        for (const segment of rel.split("/")) assertSafeFilename(segment, "A staged output filename")
        files.push({ absolute, relative: rel, size: stat.size })
        this.knownFiles.add(absolute)
        this.stagedFileCount += 1
        this.stagedBytes += stat.size
        if (this.stagedFileCount > MAX_OUTPUT_FILES) {
          throw new SourceError({
            code: "TOO_LARGE",
            what: `A write produced more than the ${MAX_OUTPUT_FILES} output files one commit may stage`,
            next: "Narrow the page selection or output template, then preview again.",
          })
        }
        const effectiveMaxBytes =
          this.availableBytes !== undefined && this.availableBytes < BigInt(this.limits.maxStagedBytes)
            ? this.availableBytes
            : BigInt(this.limits.maxStagedBytes)
        if (BigInt(this.stagedBytes) > effectiveMaxBytes) {
          throw new SourceError({
            code: "TOO_LARGE",
            what: `Staged output is ${this.stagedBytes} bytes, over the ${effectiveMaxBytes}-byte staged file limit`,
            next: "Narrow the request, free disk space, or split the document into smaller batches, then preview again.",
          })
        }
      }
    }
    walk(root)
    return files
  }

  private inputsUnchanged(): boolean {
    for (const input of this.inputs) {
      try {
        const current = hashFile(input.confined.absolute)
        if (current.size !== input.size || current.sha256 !== input.sha256) return false
      } catch {
        return false
      }
    }
    return true
  }

  private destination(finalRelative: string): PlannedOutput {
    const safe = finalRelative.trim()
    if (safe === "" || safe.startsWith("/") || safe.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
      throw planInvalid(`The planned output path "${finalRelative}" is not a clean workspace path`, "Preview again with a confined output path.")
    }
    const confined = confineOutputFile(this.workspace, safe)
    if (this.inputs.some((input) => input.confined.absolute === confined.absolute)) {
      throw planInvalid(`The planned output "${confined.relative}" would overwrite an input file`, "Choose a different output path and preview again.")
    }
    return { relative: confined.relative, absolute: confined.absolute, exists: confined.exists }
  }

  private ensureParent(absolute: string, created: string[]): void {
    const parent = dirname(absolute)
    const missing: string[] = []
    let cursor = parent
    while (!existsSync(cursor)) {
      missing.unshift(cursor)
      const next = dirname(cursor)
      if (next === cursor) break
      cursor = next
    }
    const existing = lstatSync(cursor)
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw failed(`The parent folder "${cursor}" is not a real directory`, "Choose a real workspace folder and preview again.")
    }
    for (const directory of missing) {
      this.checkDeadline()
      mkdirSync(directory)
      created.push(directory)
    }
  }

  private matchesSnapshot(current: FileSnapshot, expected: FileSnapshot, includeCtime: boolean): boolean {
    return (
      current.dev === expected.dev &&
      current.ino === expected.ino &&
      current.size === expected.size &&
      current.sha256 === expected.sha256 &&
      current.mtimeMs === expected.mtimeMs &&
      current.mode === expected.mode &&
      (!includeCtime || current.ctimeMs === expected.ctimeMs)
    )
  }

  private matchesApproved(current: FileSnapshot, approved: FileSnapshot): boolean {
    return (
      current.dev === approved.dev &&
      current.ino === approved.ino &&
      current.size === approved.size &&
      current.sha256 === approved.sha256 &&
      current.mtimeMs === approved.mtimeMs &&
      current.mode === approved.mode
    )
  }

  /** Compare content identity ignoring ctime, which linking and renaming necessarily change. */
  private matchesInstalled(current: PreciseFileSnapshot, expected: PreciseFileSnapshot): boolean {
    return (
      current.dev === expected.dev &&
      current.ino === expected.ino &&
      current.size === expected.size &&
      current.mode === expected.mode &&
      current.mtimeNs === expected.mtimeNs &&
      current.sha256 === expected.sha256
    )
  }

  private sameIdentityAndContentMetadata(current: PreciseMetadata, expected: PreciseMetadata): boolean {
    return (
      current.dev === expected.dev &&
      current.ino === expected.ino &&
      current.size === expected.size &&
      current.mtimeNs === expected.mtimeNs &&
      current.mode === expected.mode
    )
  }

  /** Refresh only ctimeNs after our own link/unlink changes nlink; never restamp mutable metadata or content. */
  private refreshGuardsCtime(dev: bigint, ino: bigint): void {
    for (const [path, guard] of this.guards) {
      if (guard.dev !== dev || guard.ino !== ino) continue
      try {
        const current = preciseMetadata(path)
        if (!this.sameIdentityAndContentMetadata(current, guard)) continue
        this.guards.set(path, { ...guard, ctimeNs: current.ctimeNs })
      } catch {
        // Keep the previous guard; a later cleanup check will preserve the path if unreadable or gone.
      }
    }
  }

  private refreshGuardAfterHardlink(path: string): void {
    const guard = this.guards.get(path)
    if (guard === undefined) return
    this.refreshGuardsCtime(guard.dev, guard.ino)
  }

  private installedDrift(observeScan = false): string | undefined {
    if (this.committedInstalled === undefined) return undefined
    for (const entry of this.committedInstalled) {
      try {
        if (!preciseMetadataMatches(preciseMetadata(entry.path), entry.snapshot)) {
          return `installed output "${entry.path}" changed during cleanup`
        }
      } catch (error) {
        return `installed output "${entry.path}" could not be verified during cleanup (${error instanceof Error ? error.message : String(error)})`
      }
      if (observeScan) this.observer?.("during-cleanup-drift-scan", entry.relative)
    }
    return undefined
  }

  private refreshInstalledAfterUnlink(removed: PreciseMetadata): void {
    if (this.committedInstalled === undefined) return
    this.committedInstalled = this.committedInstalled.map((entry) => {
      if (entry.snapshot.dev !== removed.dev || entry.snapshot.ino !== removed.ino) return entry
      try {
        const current = preciseMetadata(entry.path)
        if (!this.sameIdentityAndContentMetadata(current, entry.snapshot)) return entry
        return { ...entry, snapshot: { ...entry.snapshot, ctimeNs: current.ctimeNs } }
      } catch {
        return entry
      }
    })
  }

  private relativeStagePath(path: string): string {
    return `${this.directory.relative}/${relative(this.directory.absolute, path).split(sep).join("/")}`
  }

  private nearestExistingAncestorDev(absolute: string): number {
    let cursor = dirname(absolute)
    while (!existsSync(cursor)) {
      const parent = dirname(cursor)
      if (parent === cursor) {
        throw failed(`The destination folder for "${absolute}" does not exist`, "Check the workspace path and preview again.")
      }
      cursor = parent
    }
    const stat = lstatSync(cursor)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw failed(`The parent folder "${cursor}" is not a real directory`, "Choose a real workspace folder and preview again.")
    }
    return stat.dev
  }

  private restoreMoved(moved: string, destination: string): void {
    const occupied = lstatSync(destination, { throwIfNoEntry: false })
    if (occupied !== undefined) throw new Error("destination is occupied")
    linkSync(moved, destination)
  }

  private restoreOriginals(entries: readonly { readonly dest: PlannedOutput; readonly backup: string }[]): string | undefined {
    let problem: string | undefined
    for (const entry of [...entries].reverse()) {
      try {
        const guard = this.guards.get(entry.backup)
        if (guard === undefined) {
          problem ??= `${entry.dest.relative}: the previous file has no verified private backup; it remains in the retained private work directory ${this.directory.relative}`
          continue
        }
        try {
          const current = preciseMetadata(entry.backup)
          if (!preciseMetadataMatches(current, guard)) {
            problem ??= `${entry.dest.relative}: the previous file changed in the private work directory and was preserved at ${this.relativeStagePath(entry.backup)} for manual recovery`
          }
        } catch (error) {
          problem ??= `${entry.dest.relative}: the previous file could not be verified in the private work directory (${error instanceof Error ? error.message : String(error)}); it was preserved at ${this.relativeStagePath(entry.backup)} for manual recovery`
        }
        const current = lstatSync(entry.dest.absolute, { throwIfNoEntry: false })
        if (current !== undefined) {
          throw new Error(
            `destination is occupied by another file; refused to replace it and kept the previous file in the private work directory ${this.directory.relative}`,
          )
        }
        linkSync(entry.backup, entry.dest.absolute)
        // Only link-count metadata may change; a changed backup keeps its old guard and stays reported as uncertain.
        this.refreshGuardAfterHardlink(entry.backup)
      } catch (error) {
        problem ??= `${entry.dest.relative}: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    return problem
  }

  private rollback(
    installed: readonly { readonly dest: PlannedOutput; readonly installed: PreciseFileSnapshot }[],
    backedUp: readonly { readonly dest: PlannedOutput; readonly backup: string }[],
    created: readonly string[],
    quarantineRoot: string,
  ): string | undefined {
    let problem: string | undefined
    for (let index = installed.length - 1; index >= 0; index -= 1) {
      const entry = installed[index]
      if (entry === undefined) continue
      const quarantine = join(quarantineRoot, `installed-${index}`)
      try {
        const current = lstatSync(entry.dest.absolute, { throwIfNoEntry: false })
        if (current === undefined) continue
        renameSync(entry.dest.absolute, quarantine)
        this.knownFiles.add(quarantine)
        let moved: PreciseFileSnapshot | undefined
        let ours = false
        try {
          moved = preciseSnapshotFile(quarantine)
          ours = this.matchesInstalled(moved, entry.installed)
        } catch {
          ours = false
        }
        if (ours && moved !== undefined) {
          this.guards.set(quarantine, moved)
          this.refreshGuardsCtime(moved.dev, moved.ino)
          this.observer?.("after-quarantine-verified", entry.dest.relative)
        } else {
          try {
            this.restoreMoved(quarantine, entry.dest.absolute)
            problem ??= `${entry.dest.relative}: destination was modified after install; preserved that content in place and kept the previous file in the retained private work directory ${this.directory.relative}`
          } catch (error) {
            problem ??= `${entry.dest.relative}: destination was modified after install; preserved that content in the retained private work directory ${this.directory.relative} but could not restore it (${error instanceof Error ? error.message : String(error)})`
          }
        }
      } catch (error) {
        problem ??= `${entry.dest.relative}: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    const originalsProblem = this.restoreOriginals(backedUp)
    if (originalsProblem !== undefined) problem ??= originalsProblem
    for (const directory of [...created].reverse()) {
      try {
        if (existsSync(directory)) rmdirSync(directory)
      } catch (error) {
        problem ??= `${directory}: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    return problem
  }

  /**
   * Install staged files at their final workspace paths. Existing destinations move atomically to a private backup
   * before installation and are verified by inode and digest; all installations use atomic no-replace links from the
   * adjacent private work directory. There is no cross-device copy fallback and rollback never unlinks a user path
   * without first quarantining and verifying that it still holds this transaction's exact file.
   */
  finalize(mappings: readonly FinalMapping[]): void {
    if (mappings.length === 0) {
      throw failed("darkline completed without producing the expected output", "Check the darkline binary and input file, then preview again.")
    }
    this.checkDeadline()
    if (!this.inputsUnchanged()) {
      throw uncertain("an input file changed while darkline ran and could not be restored with confidence.")
    }
    const stageDev = lstatSync(this.directory.absolute).dev
    const seen = new Set<string>()
    const destinations = mappings.map((mapping) => {
      const stagedStat = lstatSync(mapping.staged)
      if (stagedStat.isSymbolicLink() || !stagedStat.isFile()) {
        throw failed("A staged output is not a regular file", "Check the darkline binary and preview again.")
      }
      const destination = this.destination(mapping.finalRelative)
      if (seen.has(destination.relative)) {
        throw planInvalid(`Two outputs resolve to "${destination.relative}"`, "Use a template that gives every output its own filename.")
      }
      seen.add(destination.relative)
      const verified = verifyReview(this.review, destination)
      const approved = verified?.snapshot
      if (destination.exists && approved === undefined) {
        throw planInvalid(
          `"${destination.relative}" exists and overwriting it was not shown in the preview`,
          "Preview again before committing so the overwrite is reviewed.",
        )
      }
      if (approved === undefined) {
        const current = lstatSync(destination.absolute, { throwIfNoEntry: false })
        if (current !== undefined) {
          throw planInvalid(
            `"${destination.relative}" appeared after the preview`,
            "Preview again before committing; the new destination has not been reviewed.",
          )
        }
        if (this.nearestExistingAncestorDev(destination.absolute) !== stageDev) {
          throw failed(
            `The output "${destination.relative}" is on another filesystem from the private workspace staging directory; no files were changed`,
            "Write a new output or choose a private folder on the workspace filesystem; cross-device replacement is not supported.",
          )
        }
      } else if (approved.dev !== stageDev) {
        throw failed(
          `The output "${destination.relative}" is on another filesystem from the private workspace staging directory; no files were changed`,
          "Write a new output or choose a private folder on the workspace filesystem; cross-device replacement is not supported.",
        )
      }
      const stagedSnapshot = preciseSnapshotFile(mapping.staged)
      this.knownFiles.add(mapping.staged)
      this.guards.set(mapping.staged, stagedSnapshot)
      return { mapping, destination, approved, stagedSnapshot }
    })

    let backupRoot: string
    let quarantineRoot: string
    try {
      // Prepare every private directory before moving any original, so a failure here cannot strand or delete a backup.
      backupRoot = this.subdir("backup")
      quarantineRoot = this.subdir("quarantine")
    } catch {
      throw failed(
        "The private staging directories could not be created, so no user files were changed",
        "Check workspace free space and permissions, then preview again or choose a private folder on the workspace filesystem.",
      )
    }
    const backedUp: { readonly dest: PlannedOutput; readonly backup: string; readonly moved: PreciseFileSnapshot }[] = []
    try {
      for (const [index, entry] of destinations.entries()) {
        this.checkDeadline()
        if (entry.approved === undefined) continue
        this.observer?.("before-backup", entry.destination.relative)
        let current: FileSnapshot
        try {
          current = snapshotFile(entry.destination.absolute)
        } catch {
          throw planInvalid(
            `"${entry.destination.relative}" changed since the preview`,
            "Preview again before committing; the existing destination is no longer what was reviewed.",
          )
        }
        if (!this.matchesSnapshot(current, entry.approved, true)) {
          throw planInvalid(
            `"${entry.destination.relative}" changed since the preview`,
            "Preview again before committing; the existing destination is no longer what was reviewed.",
          )
        }
        const backup = join(backupRoot, `file-${index}`)
        this.observer?.("before-backup-rename", entry.destination.relative)
        this.sawUserMutation = true
        renameSync(entry.destination.absolute, backup)
        this.knownFiles.add(backup)
        let moved: PreciseFileSnapshot
        try {
          moved = preciseSnapshotFile(backup)
        } catch (error) {
          let restoreProblem: string | undefined
          try {
            this.restoreMoved(backup, entry.destination.absolute)
            try {
              this.guards.set(backup, preciseMetadata(backup))
            } catch {
              // An unreadable restored backup is preserved by cleanup as an unknown entry.
            }
          } catch (restoreError) {
            restoreProblem = restoreError instanceof Error ? restoreError.message : String(restoreError)
          }
          if (restoreProblem !== undefined) {
            this.retainStage = true
            throw uncertain(`"${entry.destination.relative}" could not be verified during backup and could not be restored (${restoreProblem}).`)
          }
          throw failed(
            `The previous file "${entry.destination.relative}" could not be verified during backup (${error instanceof Error ? error.message : String(error)})`,
            "Preview again before committing, or choose a new output path.",
          )
        }
        if (!this.matchesApproved(moved.legacy, entry.approved)) {
          this.guards.set(backup, moved)
          let restoreProblem: string | undefined
          try {
            this.restoreMoved(backup, entry.destination.absolute)
            this.refreshGuardsCtime(moved.dev, moved.ino)
          } catch (restoreError) {
            restoreProblem = restoreError instanceof Error ? restoreError.message : String(restoreError)
          }
          if (restoreProblem !== undefined) {
            this.retainStage = true
            throw uncertain(`"${entry.destination.relative}" changed while being moved to the private backup and could not be restored (${restoreProblem}).`)
          }
          throw planInvalid(
            `"${entry.destination.relative}" changed before it could be backed up`,
            "Preview again before committing, or choose a new output path; the existing destination is no longer what was reviewed.",
          )
        }
        this.guards.set(backup, moved)
        this.refreshGuardsCtime(moved.dev, moved.ino)
        backedUp.push({ dest: entry.destination, backup, moved })
        this.observer?.("after-backup", entry.destination.relative)
      }
    } catch (error) {
      const problem = this.restoreOriginals(backedUp)
      if (problem !== undefined) {
        this.retainStage = true
        const detail = error instanceof Error ? error.message : String(error)
        throw uncertain(`backup failed and earlier originals could not all be restored (${problem}); original error: ${detail}`)
      }
      if (error instanceof SourceError) throw error
      throw failed(
        `The previous file could not be backed up before install, so no user output was changed (${error instanceof Error ? error.message : String(error)})`,
        "Check the workspace permissions and preview again.",
      )
    }

    const installed: { readonly dest: PlannedOutput; readonly installed: PreciseFileSnapshot }[] = []
    const created: string[] = []
    let finalRollbackDone = false
    try {
      for (const entry of destinations) {
        this.checkDeadline()
        this.sawUserMutation = true
        this.ensureParent(entry.destination.absolute, created)
        this.observer?.("before-install", entry.destination.relative)
        try {
          linkSync(entry.mapping.staged, entry.destination.absolute)
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (code === "EEXIST") {
            throw planInvalid(
              `"${entry.destination.relative}" appeared after the preview`,
              "Preview again before committing; the new destination has not been reviewed.",
            )
          }
          if (code === "EXDEV" || code === "EPERM" || code === "EOPNOTSUPP" || code === "ENOTSUP") {
            throw failed(
              `The output "${entry.destination.relative}" could not be installed atomically with a hard link from the private workspace staging directory (${code})`,
              "Choose a new output path or a private folder on the same workspace filesystem; cross-device and non-hard-link replacement is not supported.",
            )
          }
          throw error
        }
        installed.push({ dest: entry.destination, installed: entry.stagedSnapshot })
        const linked = preciseSnapshotFile(entry.destination.absolute)
        if (!this.matchesInstalled(linked, entry.stagedSnapshot)) {
          throw failed(
            `The installed output "${entry.destination.relative}" did not match the staged file after linking`,
            "Preview again or choose a new output path; the destination was changed concurrently.",
          )
        }
        installed[installed.length - 1] = { dest: entry.destination, installed: linked }
        this.guards.set(entry.mapping.staged, linked)
        this.observer?.("after-install", entry.destination.relative)
      }
      for (const entry of installed) {
        this.observer?.("before-complete", entry.dest.relative)
      }
      const installedCheck = (entry: (typeof installed)[number]): string | undefined => {
        try {
          if (!preciseMetadataMatches(preciseMetadata(entry.dest.absolute), entry.installed)) {
            return `${entry.dest.relative}: installed output changed before completion`
          }
        } catch (error) {
          return `${entry.dest.relative}: installed output could not be verified before completion (${error instanceof Error ? error.message : String(error)})`
        }
        return undefined
      }
      const backupCheck = (entry: (typeof backedUp)[number]): string | undefined => {
        try {
          if (!preciseMetadataMatches(preciseMetadata(entry.backup), entry.moved)) {
            return `${entry.dest.relative}: the previous file changed while the commit was in progress`
          }
        } catch (error) {
          return `${entry.dest.relative}: the previous file could not be re-verified before completion (${error instanceof Error ? error.message : String(error)})`
        }
        return undefined
      }
      const finalPass = (reverse: boolean): string | undefined => {
        let problem: string | undefined
        const installedOrder = reverse ? [...installed].reverse() : installed
        for (const entry of installedOrder) {
          problem ??= installedCheck(entry)
          this.observer?.("after-final-installed-check", entry.dest.relative)
        }
        const backupOrder = reverse ? [...backedUp].reverse() : backedUp
        for (const entry of backupOrder) {
          problem ??= backupCheck(entry)
          this.observer?.("after-final-backup-check", entry.dest.relative)
        }
        return problem
      }
      // All heavy reads happened while creating the precise snapshots; completion uses short metadata sweeps only.
      const finalProblem = finalPass(false) ?? finalPass(true)
      if (finalProblem !== undefined) {
        const problem = this.rollback(installed, backedUp, created, quarantineRoot)
        this.retainStage = true
        finalRollbackDone = true
        if (problem !== undefined) {
          throw uncertain(
            `final verification failed (${finalProblem}) and restoration also failed (${problem}); inspect the retained private work directory ${this.directory.relative} and restore preserved files manually.`,
          )
        }
        throw uncertain(
          `final verification failed (${finalProblem}); this transaction's installed files were rolled back, the previous file was restored where possible, and private evidence was retained in ${this.directory.relative} for manual inspection.`,
        )
      }
      this.committedInstalled = installed.map((entry) => ({
        path: entry.dest.absolute,
        relative: entry.dest.relative,
        snapshot: entry.installed,
      }))
    } catch (error) {
      if (finalRollbackDone) throw error
      const problem = this.rollback(installed, backedUp, created, quarantineRoot)
      if (problem !== undefined) {
        this.retainStage = true
        throw uncertain(`a change failed after earlier files were installed and restoration failed (${problem}).`)
      }
      const detail = error instanceof Error ? error.message : String(error)
      if (error instanceof SourceError) throw error
      throw failed(`The commit failed before any user file was left changed; earlier changes were rolled back (${detail})`, "Check the workspace permissions and preview again.")
    }
    this.cleanup()
  }

  private scratchCleanup(): void {
    const skipped: string[] = []
    const removeRoot = (root: string): void => {
      if (!existsSync(root)) return
      for (const entry of readdirSync(root, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
        const absolute = join(root, entry.name)
        const stat = lstatSync(absolute)
        if (stat.isSymbolicLink()) {
          skipped.push(absolute)
          continue
        }
        if (stat.isDirectory()) {
          this.knownDirs.add(absolute)
          removeRoot(absolute)
          try {
            rmdirSync(absolute)
          } catch {
            skipped.push(absolute)
          }
          continue
        }
        if (stat.isFile()) {
          try {
            unlinkSync(absolute)
          } catch {
            skipped.push(absolute)
          }
          continue
        }
        skipped.push(absolute)
      }
    }
    for (const root of this.outputRoots) {
      removeRoot(root)
      try {
        if (existsSync(root)) rmdirSync(root)
      } catch {
        skipped.push(root)
      }
    }
    for (const directory of [...this.knownDirs].sort((left, right) => right.length - left.length)) {
      try {
        if (existsSync(directory)) rmdirSync(directory)
      } catch {
        if (directory !== this.directory.absolute) skipped.push(directory)
      }
    }
    if (existsSync(this.directory.absolute)) {
      this.retainStage = true
      const detail = skipped.length > 0 ? ` (preserved: ${skipped.map((path) => this.relativeStagePath(path)).join(", ")})` : ""
      throw uncertain(
        `unknown entries were preserved in the retained private work directory ${this.directory.relative}${detail}; inspect it manually before retrying.`,
      )
    }
  }

  private unexpectedEntries(): string[] {
    const unexpected: string[] = []
    if (!existsSync(this.directory.absolute)) return unexpected
    const walk = (at: string): void => {
      for (const entry of readdirSync(at, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
        const absolute = join(at, entry.name)
        const stat = lstatSync(absolute)
        if (stat.isSymbolicLink()) {
          unexpected.push(absolute)
          continue
        }
        if (stat.isDirectory()) {
          if (!this.knownDirs.has(absolute)) {
            unexpected.push(absolute)
            continue
          }
          walk(absolute)
          continue
        }
        if (!stat.isFile() || !this.knownFiles.has(absolute)) unexpected.push(absolute)
      }
    }
    walk(this.directory.absolute)
    return unexpected
  }

  private stopCleanup(what: string): never {
    this.retainStage = true
    throw uncertain(what)
  }

  /** Validate every held private file and installed destination before any destructive cleanup operation. */
  private verifyHeldFilesBeforeCleanup(): void {
    const drift = this.installedDrift()
    if (drift !== undefined) {
      this.stopCleanup(`${drift}; preserved in the retained private work directory ${this.directory.relative} for manual inspection.`)
    }
    const unexpected = this.unexpectedEntries()
    if (unexpected.length > 0) {
      this.stopCleanup(
        `unknown entries were preserved in the retained private work directory ${this.directory.relative}: ${unexpected.map((path) => this.relativeStagePath(path)).join(", ")}; inspect it manually.`,
      )
    }
    for (const path of this.knownFiles) {
      const present = lstatSync(path, { throwIfNoEntry: false })
      if (present === undefined) {
        this.stopCleanup(
          `private file ${this.relativeStagePath(path)} is missing before cleanup; the remaining private entries were preserved in the retained private work directory ${this.directory.relative} for manual inspection.`,
        )
      }
      if (present.isSymbolicLink() || !present.isFile()) {
        this.stopCleanup(
          `non-regular private entry ${this.relativeStagePath(path)} was preserved in the retained private work directory ${this.directory.relative}; inspect it manually.`,
        )
      }
      const guard = this.guards.get(path)
      if (guard === undefined) {
        this.stopCleanup(
          `unknown private file ${this.relativeStagePath(path)} was preserved in the retained private work directory ${this.directory.relative}; inspect it manually.`,
        )
      }
      let current: PreciseMetadata
      try {
        current = preciseMetadata(path)
      } catch (error) {
        this.stopCleanup(
          `private file ${this.relativeStagePath(path)} could not be verified before cleanup (${error instanceof Error ? error.message : String(error)}); it was preserved in ${this.directory.relative} for manual inspection.`,
        )
      }
      if (!preciseMetadataMatches(current, guard)) {
        this.stopCleanup(
          `private file ${this.relativeStagePath(path)} changed after verification and was preserved in the retained private work directory ${this.directory.relative}; inspect and recover it manually before doing anything else.`,
        )
      }
    }
  }

  private strictCleanup(): void {
    this.verifyHeldFilesBeforeCleanup()
    for (const path of [...this.knownFiles].reverse()) {
      // Sweep installed destinations first, then perform the final private-file guard immediately before unlink so a
      // held-file edit made while that destination scan runs cannot be missed.
      const drift = this.installedDrift(true)
      if (drift !== undefined) {
        this.stopCleanup(`${drift}; preserved in the retained private work directory ${this.directory.relative} for manual inspection.`)
      }
      const present = lstatSync(path, { throwIfNoEntry: false })
      if (present === undefined) {
        this.stopCleanup(
          `private file ${this.relativeStagePath(path)} disappeared before removal; the remaining private entries were preserved in the retained private work directory ${this.directory.relative} for manual inspection.`,
        )
      }
      if (present.isSymbolicLink() || !present.isFile()) {
        this.stopCleanup(
          `non-regular private entry ${this.relativeStagePath(path)} was preserved in the retained private work directory ${this.directory.relative}; inspect it manually.`,
        )
      }
      const guard = this.guards.get(path)
      if (guard === undefined) {
        this.stopCleanup(
          `unknown private file ${this.relativeStagePath(path)} was preserved in the retained private work directory ${this.directory.relative}; inspect it manually.`,
        )
      }
      let current: PreciseMetadata
      try {
        current = preciseMetadata(path)
      } catch (error) {
        this.stopCleanup(
          `private file ${this.relativeStagePath(path)} could not be verified before removal (${error instanceof Error ? error.message : String(error)}); it was preserved in ${this.directory.relative} for manual inspection.`,
        )
      }
      if (!preciseMetadataMatches(current, guard)) {
        this.stopCleanup(
          `private file ${this.relativeStagePath(path)} changed after verification and was preserved in the retained private work directory ${this.directory.relative}; inspect and recover it manually before doing anything else.`,
        )
      }
      // No filesystem lock can cover the final instant between this metadata guard and the unlink syscall itself.
      try {
        unlinkSync(path)
      } catch (error) {
        this.stopCleanup(
          `private file ${this.relativeStagePath(path)} could not be removed (${error instanceof Error ? error.message : String(error)}); it was preserved in ${this.directory.relative} for manual inspection.`,
        )
      }
      this.knownFiles.delete(path)
      this.guards.delete(path)
      this.observer?.("after-cleanup-unlink", this.relativeStagePath(path))
      this.refreshGuardsCtime(guard.dev, guard.ino)
      this.refreshInstalledAfterUnlink(guard)
    }
    const driftAfterRemoval = this.installedDrift()
    if (driftAfterRemoval !== undefined) {
      this.stopCleanup(`${driftAfterRemoval}; preserved in the retained private work directory ${this.directory.relative} for manual inspection.`)
    }
    const unexpected = this.unexpectedEntries()
    if (unexpected.length > 0) {
      this.stopCleanup(
        `unknown entries were preserved in the retained private work directory ${this.directory.relative}: ${unexpected.map((path) => this.relativeStagePath(path)).join(", ")}; inspect it manually.`,
      )
    }
    for (const directory of [...this.knownDirs].sort((left, right) => right.length - left.length)) {
      try {
        if (existsSync(directory)) rmdirSync(directory)
      } catch (error) {
        this.stopCleanup(
          `private directory ${this.relativeStagePath(directory)} could not be removed (${error instanceof Error ? error.message : String(error)}); it was preserved in ${this.directory.relative} for manual inspection.`,
        )
      }
    }
  }

  /**
   * Before any user mutation, clear private scratch output entries without following links. After user mutation,
   * remove only verified known private files and empty known directories: every held file is validated before the first
   * unlink and immediately before its own removal, unknown entries are preserved, and there is no recursive delete.
   */
  cleanup(): void {
    if (this.retainStage) return
    if (!existsSync(this.directory.absolute)) return
    try {
      if (!this.sawUserMutation) this.scratchCleanup()
      else this.strictCleanup()
    } catch (error) {
      this.retainStage = true
      if (error instanceof SourceError) throw error
      throw uncertain(
        `private staging cleanup failed (${error instanceof Error ? error.message : String(error)}); preserved in the retained private work directory ${this.directory.relative} for manual inspection.`,
      )
    }
  }
}

export function beginCommitStage(
  workspace: Workspace,
  limits: StageLimits,
  inputs: readonly ConfinedPath[],
  review?: PlanReview | undefined,
  observer?: CommitStageObserver | undefined,
  freeSpace?: FreeSpaceProbe | undefined,
): CommitStage {
  return new CommitStage(workspace, limits, inputs, review, observer, freeSpace)
}
