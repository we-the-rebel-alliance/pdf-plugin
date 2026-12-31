# Quick start

Configure `pdf-plugin` in `opencode.jsonc`:

```jsonc
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/pdf-plugin#v0.0.8",
      "options": {
        "access": "all"
      }
    }
  ]
}
```

No sign-in is needed. Ask the agent to run `tools.pdf.status` to confirm the plugin is ready, then inspect or read a
workspace PDF with `tools.pdf.info` and `tools.pdf.text`. Cite quotes with the `page` number returned by the tool, for
example "(page 2)". When the `darkline` binary cannot run or the selected OCR directory lacks a detector or
recogniser, `status` answers `state: "error"` and its `nextStep` names what is missing. OCR is optional and
ordinary reading works without an OCR directory. A ready response omits the model inventory and variant, so if OCR
is requested without models, report that local OCR models are needed instead of claiming OCR ran.

Preview a write before committing:

```json
{ "file": "reports/quarterly.pdf", "output": "outputs/pdf/page-{page}.png", "pages": "1-2" }
```

Call `tools.pdf.plan_render` with that object, show the preview, then call `tools.pdf.render` with only the returned
`planId`. Under `all` the commit runs under the person's OpenCode permission rules, `ask-changes` asks before it, and
`read-only` denies it with no prompt. A preview never writes files; commits stage output in a private work directory and
refuse new or changed destinations.
