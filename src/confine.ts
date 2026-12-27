/**
 * Workspace path confinement: resolves relative and absolute paths strictly inside the workspace (or project
 * directory when present), rejecting `..` escapes, `~`, URLs, NUL bytes, `-` stdin, `.git/`, and symlink escapes.
 *
 * A path is confined exactly once by a handler, and the confined absolute path is what the provider passes to the
 * CLI, so a relative `..` path can never be handed on twice. The provider confines what it is given once more as
 * defence in depth; an absolute path already inside the workspace resolves to itself, so that second check is
 * idempotent and never reinterprets a path against a different base.
 *
 * Writes are fail-closed: a dangling symbolic link anywhere on the path is refused, because the operating system
 * would otherwise create the file at the link's target, which may sit outside the workspace.
 */
import { chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"

export interface Workspace {
  readonly directory: string
  readonly projectDirectory?: string | undefined
}

export interface ConfinedPath {
  /** The canonical absolute path inside the workspace. */
  readonly absolute: string
  /** The path as reported to a person: relative to the workspace, or to the matched root when it sits beside it. */
  readonly relative: string
  /** The workspace root the path was matched against. */
  readonly root: string
}

export interface ConfinedOutput extends ConfinedPath {
  /** Whether a regular file already exists at the destination. */
  readonly exists: boolean
}

export interface OwnedWorkDir {
  /** The private directory created inside the workspace. */
  readonly absolute: string
  /** The directory reported relative to the workspace root. */
  readonly relative: string
  /** The workspace root that owns it. */
  readonly root: string
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
}

/** Nearest existing ancestor resolved via `realpathSync.native`, preserving missing trailing segments. */
function realish(path: string): string {
  let cursor = resolve(path)
  const rest: string[] = []
  while (!existsSync(cursor)) {
    const parent = dirname(cursor)
    if (parent === cursor) break
    rest.unshift(cursor.slice(parent.length + 1))
    cursor = parent
  }
  return join(realpathSync.native(cursor), ...rest)
}

function inputInvalid(what: string, next: string): SourceError {
  return new SourceError({ code: "INPUT_INVALID", what, next })
}

function checkRawPath(raw: string): string {
  if (typeof raw !== "string" || raw.trim() === "" || raw.includes("\0")) {
    throw inputInvalid("The PDF path is empty or invalid", "Provide a path inside the workspace, such as docs/report.pdf.")
  }
  const trimmed = raw.trim()
  if (trimmed === "-") {
    throw inputInvalid('Standard input "-" is not a workspace file path', "Pass a workspace file path instead.")
  }
  if (trimmed.startsWith("~")) {
    throw inputInvalid(`"${trimmed}" is outside the workspace`, "Use a path inside the workspace rather than ~.")
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[a-z]:[\\/]/i.test(trimmed)) {
    throw inputInvalid(`"${trimmed}" is a URL; this plugin reads only local workspace files`, "Save the file inside the workspace first.")
  }
  if (trimmed.split(/[\\/]/u).includes("..")) {
    throw inputInvalid(`"${trimmed}" contains parent traversal (..)`, "Use a clean path inside the workspace without .. segments.")
  }
  return trimmed
}

/**
 * Refuse a dangling symbolic link on the path.
 *
 * `realpathSync` resolves every link that exists, so a link whose target is missing is the one case that survives
 * resolution as the link itself. Opening such a path for writing creates the target, which may be anywhere, so it is
 * refused whatever the mode.
 */
function assertNoDanglingLink(candidate: string): void {
  let cursor = resolve(candidate)
  while (true) {
    let isLink = false
    try {
      isLink = lstatSync(cursor).isSymbolicLink()
    } catch {
      isLink = false
    }
    if (isLink && !existsSync(cursor)) {
      throw inputInvalid(
        `"${cursor}" is a symbolic link whose target does not exist`,
        "Replace the link with a real file, or point it at a file inside the workspace.",
      )
    }
    const parent = dirname(cursor)
    if (parent === cursor) return
    cursor = parent
  }
}

function resolveRoots(workspace: Workspace): readonly string[] {
  const roots = [workspace.directory, workspace.projectDirectory]
    .filter((root): root is string => typeof root === "string" && root.trim() !== "")
    .map((root) => realish(root))
  return [...new Set(roots)]
}

function toPosixRelative(root: string, target: string): string {
  const rel = relative(root, target) || "."
  return rel.split(sep).join("/")
}

export function confinePath(workspace: Workspace, rawPath: string, mode: "read" | "write" | "dir"): ConfinedPath {
  const trimmed = checkRawPath(rawPath)
  const roots = resolveRoots(workspace)
  if (roots.length === 0) {
    throw inputInvalid("No workspace root is configured", "Open a workspace folder before calling PDF tools.")
  }
  const candidate = resolve(workspace.directory, trimmed)
  assertNoDanglingLink(candidate)
  const real = realish(candidate)
  const matchedRoot = roots.find((root) => inside(root, real))
  if (matchedRoot === undefined) {
    throw inputInvalid(`"${trimmed}" is outside the workspace`, "Use a path inside the workspace without links leading out.")
  }
  const relFromMatch = relative(matchedRoot, real)
  if (relFromMatch.split(sep).includes(".git")) {
    throw inputInvalid(`"${trimmed}" sits inside .git`, "Choose a path outside .git.")
  }
  if (mode === "read") {
    if (!existsSync(real)) {
      throw inputInvalid(`"${trimmed}" does not exist`, "Check the workspace-relative file path and try again.")
    }
    const stat = lstatSync(real)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw inputInvalid(`"${trimmed}" is not a regular file`, "Pass a regular PDF or image file inside the workspace.")
    }
  }
  const primaryRoot = roots[0] ?? matchedRoot
  const reportRoot = inside(primaryRoot, real) ? primaryRoot : matchedRoot
  return {
    absolute: real,
    relative: toPosixRelative(reportRoot, real),
    root: matchedRoot,
  }
}

/**
 * A folder a command will write files into by name, confined and checked before the command runs.
 *
 * `darkline` writes an export's figures with `std::fs::write(dir.join(name))` (`crates/export/src/files.rs`), at
 * names it chooses (`image-<object>.jpg`, `image-<object>.png`, and so on). A symbolic link planted at one of those
 * names is followed by that write, which would put file content wherever the link points. The folder itself is
 * therefore checked strictly: if it exists it must be a real directory, not a link, and it must be empty, so no
 * pre-planted link can be overwritten and nothing already there can be replaced.
 *
 * The folder is not created here. Upstream creates it only when it has a figure to write, so a PDF with no figures
 * leaves no empty folder behind.
 */
/** Refuse a symbolic link in any existing segment of a raw workspace path that is about to be written. */
function rejectSymlinkSegments(workspace: Workspace, rawPath: string): void {
  const trimmed = checkRawPath(rawPath)
  const candidate = resolve(workspace.directory, trimmed)
  const roots = [workspace.directory, workspace.projectDirectory]
    .filter((root): root is string => typeof root === "string" && root.trim() !== "")
    .map((root) => resolve(root))
  const root = roots.find((entry) => inside(entry, candidate))
  if (root === undefined) return
  const rel = relative(root, candidate)
  if (rel === "") return
  let cursor = root
  for (const segment of rel.split(sep)) {
    cursor = join(cursor, segment)
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(cursor)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") break
      throw error
    }
    if (stat.isSymbolicLink()) {
      throw inputInvalid(
        `"${trimmed}" passes through a symbolic link`,
        "Choose a real workspace path without symbolic links, then preview again.",
      )
    }
  }
}

/**
 * Confine a file destination for writing, refusing symbolic links anywhere on the path and a directory at the end.
 * A regular file that already exists is allowed and reported as `exists`, so a preview can show its overwrite intent.
 */
export function confineOutputFile(workspace: Workspace, rawPath: string): ConfinedOutput {
  rejectSymlinkSegments(workspace, rawPath)
  const confined = confinePath(workspace, rawPath, "write")
  let exists = false
  try {
    const stat = lstatSync(confined.absolute)
    if (stat.isSymbolicLink()) {
      throw inputInvalid(`"${confined.relative}" is a symbolic link`, "Choose a real destination path without symbolic links.")
    }
    if (!stat.isFile()) {
      throw inputInvalid(`"${confined.relative}" exists and is not a regular file`, "Choose a file destination path that is not a directory.")
    }
    exists = true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  return { ...confined, exists }
}

/**
 * Confine a directory destination for writing without creating it, refusing symbolic links on the path and a
 * regular file at the end. A missing directory is allowed; it is created only by the commit.
 */
export function confineOutputDir(workspace: Workspace, rawPath: string): ConfinedPath {
  rejectSymlinkSegments(workspace, rawPath)
  const confined = confinePath(workspace, rawPath, "dir")
  try {
    const stat = lstatSync(confined.absolute)
    if (stat.isSymbolicLink()) {
      throw inputInvalid(`"${confined.relative}" is a symbolic link`, "Choose a real workspace directory without symbolic links.")
    }
    if (!stat.isDirectory()) {
      throw inputInvalid(`"${confined.relative}" exists and is not a directory`, "Choose a workspace directory path, not a file.")
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  return confined
}

/** Create a private, uniquely named work directory inside the workspace for staging a commit. */
export function createOwnedWorkDir(workspace: Workspace): OwnedWorkDir {
  const root = confinePath(workspace, ".", "dir")
  const stat = lstatSync(root.absolute)
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw inputInvalid("The workspace root is not a real directory", "Open a workspace directory on a local filesystem.")
  }
  const absolute = mkdtempSync(join(root.absolute, ".pdf-plugin-work-"))
  chmodSync(absolute, 0o700)
  return { absolute, relative: toPosixRelative(root.absolute, absolute), root: root.absolute }
}

export function confineFiguresDir(workspace: Workspace, rawDir: string): ConfinedPath {
  const confined = confineOutputDir(workspace, rawDir)
  if (!existsSync(confined.absolute)) return confined

  const stat = lstatSync(confined.absolute)
  if (stat.isSymbolicLink()) {
    throw inputInvalid(
      `"${confined.relative}" is a symbolic link, and an export writes its figures by name inside that folder`,
      `Remove the link and let the export create the folder, or name a fresh folder in imagesDir.`,
    )
  }
  if (!stat.isDirectory()) {
    throw inputInvalid(
      `"${confined.relative}" exists and is not a directory, and an export writes its figures inside it`,
      `Move that file aside, or name a fresh folder in imagesDir.`,
    )
  }
  const entries = readdirSync(confined.absolute)
  if (entries.length > 0) {
    throw inputInvalid(
      `"${confined.relative}" already holds ${entries.length === 1 ? "an entry" : `${entries.length} entries`}, and an export writes its figures by name inside that folder`,
      `Export into an empty folder, or empty that one first, so a file already there cannot be replaced.`,
    )
  }
  return confined
}
