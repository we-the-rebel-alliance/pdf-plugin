/**
 * Subprocess entry used for planning or committing against a durable journal.
 *
 * Args: workspace directory, darkline binary path, execution journal path, method, payload. A payload starting with
 * `{` is a JSON plan input; anything else is a commit planId.
 */
import { openPdfRegistration } from "./pdf-host.ts"

const [workspaceDir, binaryPath, journalPath, method, payload] = process.argv.slice(2)
if (
  workspaceDir === undefined ||
  binaryPath === undefined ||
  journalPath === undefined ||
  method === undefined ||
  payload === undefined
) {
  throw new Error("commit-worker needs workspace, binaryPath, journalPath, method and payload")
}
const host = await openPdfRegistration(workspaceDir, binaryPath, journalPath)
try {
  const answer = await host.call(method, payload.startsWith("{") ? (JSON.parse(payload) as unknown) : { planId: payload })
  process.stdout.write(`${JSON.stringify(answer)}\n`)
} finally {
  await host.dispose()
}
