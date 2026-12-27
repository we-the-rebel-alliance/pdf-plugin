/**
 * `@we-the-rebel-alliance/pdf-plugin`: local PDF inspection, search, OCR, rendering, diff, transformation, export,
 * annotation, form filling, and redaction over Darkline's headless CLI (`darkline`).
 */
import { Plugin } from "@opencode/plugin"
import { assertHost, register, type HostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import { grantWiring } from "./grants.ts"
import { handlersFor } from "./handlers/index.ts"
import { manifest, packageName, version } from "./manifest.ts"
import { readOptions } from "./options.ts"
import { createDarklineProvider } from "./provider/darkline.ts"
import { DarklineRunner } from "./provider/runner.ts"
import { readSkills, registerSkills } from "./skills.ts"

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(context, hostRegister?: HostRegistration["register"]) {
    assertHost(context, manifest)
    const skills = readSkills()
    const options = readOptions(context.options)
    const runner = new DarklineRunner({ options })
    const provider = createDarklineProvider(runner)

    const handlers = handlersFor({
      workspace: {
        directory: context.location.directory,
        projectDirectory: context.location.project.directory,
      },
      provider,
      manifest,
      version,
      hostVersion: context.app.version,
    })

    const wiring = grantWiring(context, packageName)
    const registerWith = hostRegister ?? register
    const registration = await registerWith(context, manifest, handlers, {
      ...(wiring === undefined ? {} : { grant: wiring }),
      telemetry: { version },
    })
    let skillRegistration: Awaited<ReturnType<typeof registerSkills>>
    try {
      skillRegistration = await registerSkills(context, skills)
    } catch (error) {
      await registration.dispose()
      throw error
    }
    return async () => {
      await skillRegistration.dispose()
      await registration.dispose()
    }
  },
})
