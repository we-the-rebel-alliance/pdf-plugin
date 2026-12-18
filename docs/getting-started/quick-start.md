# Quick start

Configure `pdf-plugin` in `opencode.jsonc`:

```jsonc
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/pdf-plugin#v0.0.1",
      "options": {
        "access": "all"
      }
    }
  ]
}
```

Ask the agent to run `tools.pdf.status` to confirm the plugin is ready, then inspect or read a workspace PDF with
`tools.pdf.info` and `tools.pdf.text`. When the `darkline` binary cannot run, or the OCR detection or recognition
model local OCR needs is missing, `status` answers `state: "error"` and its `nextStep` names what is missing.
