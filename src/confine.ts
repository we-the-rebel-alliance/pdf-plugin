/**
 * Workspace path confinement: resolves relative and absolute paths strictly inside the workspace (or project
 * directory when present), rejecting `..` escapes, `~`, URLs, NUL bytes, `-` stdin, `.git/`, and symlink escapes.
 */
import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"

export interface Workspace {
  readonly directory: string
  readonly projectDirectory?: string | undefined
}

export interface ConfinedPath {
  readonly absolute: string
  readonly relative: string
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

function resolveRoots(workspace: Workspace): readonly string[] {
  return [workspace.directory, workspace.projectDirectory]
    .filter((root): root is string => typeof root === "string" && root.trim() !== "")
    .map((root) => realish(root))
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
  const primaryRoot = roots[0] ?? real
  return {
    absolute: real,
    relative: toPosixRelative(primaryRoot, real),
  }
}

export function ensureConfinedDir(workspace: Workspace, rawDir: string): ConfinedPath {
  const confined = confinePath(workspace, rawDir, "dir")
  mkdirSync(confined.absolute, { recursive: true })
  return confinePath(workspace, rawDir, "dir")
}
