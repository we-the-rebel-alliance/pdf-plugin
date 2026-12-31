/**
 * Subprocess entry used to interrupt a real commit mid-flight.
 *
 * Args: workspace directory, darkline binary path, execution journal path, commit method, planId.
 */
import { openPdfRegistration } from "./pdf-host.ts"

const [workspaceDir, binaryPath, journalPath, method, planId] = process.argv.slice(2)
if (
  workspaceDir === undefined ||
  binaryPath === undefined ||
  journalPath === undefined ||
  method === undefined ||
  planId === undefined
) {
  throw new Error("commit-worker needs workspace, binaryPath, journalPath, method and planId")
}
const host = await openPdfRegistration(workspaceDir, binaryPath, journalPath)
try {
  const answer = await host.call(method, { planId })
  process.stdout.write(`${JSON.stringify(answer)}\n`)
} finally {
  await host.dispose()
}
