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

Ask the agent to run `tools.pdf.status` to confirm `darkline` and local OCR models are available, then inspect or read
a workspace PDF with `tools.pdf.info` and `tools.pdf.text`.
