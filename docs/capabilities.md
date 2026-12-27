# Capabilities

`pdf-plugin` declares 11 read methods (5 reads and 6 read-only `plan_*` previews) and 6 commit methods for 6
preview-then-commit actions (17 methods total), all operating locally over workspace PDFs via Darkline.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | `pdf.status` |
| `info` | read | none | `pdf.read`, `file.read` |
| `text` | read | none | `pdf.read`, `file.read` |
| `search` | read | none | `pdf.read`, `file.read` |
| `diff` | read | none | `pdf.read`, `file.read` |
| `plan_render` | read | none | `pdf.read`, `file.read` |
| `render` | write | none | `pdf.render`, `file.read`, `file.write` |
| `plan_transform` | read | none | `pdf.read`, `file.read` |
| `transform` | write | none | `pdf.transform`, `file.read`, `file.write` |
| `plan_export` | read | none | `pdf.read`, `file.read` |
| `export` | export | none | `pdf.export`, `file.read`, `file.write` |
| `plan_annotate` | read | none | `pdf.read`, `file.read` |
| `annotate` | write | none | `pdf.annotate`, `file.read`, `file.write` |
| `plan_form` | read | none | `pdf.read`, `file.read` |
| `form` | write | none | `pdf.form`, `file.read`, `file.write` |
| `plan_redact` | read | none | `pdf.read`, `file.read` |
| `redact` | delete | none | `pdf.redact`, `file.read`, `file.write` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `pdf.render` | local | `plan_render` | `render` |
| `pdf.transform` | local | `plan_transform` | `transform` |
| `pdf.export` | local | `plan_export` | `export` |
| `pdf.annotate` | local | `plan_annotate` | `annotate` |
| `pdf.form` | local | `plan_form` | `form` |
| `pdf.redact` | irreversible | `plan_redact` | `redact` |

### Bus events

None.
<!-- /generated:capabilities -->
