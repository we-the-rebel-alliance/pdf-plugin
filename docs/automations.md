# Automations

`pdf-plugin` declares no event or snapshot sources (`sources: []`) and no bus events, so there is no scheduled feed to
poll. Local file writes pair a preview that writes nothing with a commit; under `all` the commit runs under the person's
OpenCode permission rules, `ask-changes` asks before it, `read-only` denies it with no prompt, and a manifest
`effect: "deny"` is always off.

<!-- generated:automations -->
<!-- /generated:automations -->
