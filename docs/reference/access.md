# Access

`access` is the plugin's ceiling. It has three levels, and the default is `all`.

| Level | Runs a read | Runs a write |
|---|---|---|
| `all` | yes | yes |
| `ask-changes` | yes | asks the person first |
| `read-only` | yes | no |

Pdf declares five reads (`status`, `info`, `text`, `search`, `diff`) and six preview-then-commit actions in five
writing methods: `render`, `transform`, `export`, `annotate` and `form`. Four of them are class `write` and follow
`access`; `export` is class `export`, which the contract gates exactly as it gates a write. Under `all` each runs,
under `ask-changes` the person confirms it first, and under `read-only` it is refused with `PERMISSION_DENIED`. Every
read runs at all three levels.

`redact` is different. It permanently destroys content, so its method is class `delete`, its action declares
`effect: "irreversible"`, and its method declares `effect: "ask"`. That narrows every level: under `all` and under
`ask-changes` the person confirms the plan before the commit runs, and under `read-only` the commit is refused.

| Method | Class | Under `all` | Under `ask-changes` | Under `read-only` |
|---|---|---|---|---|
| `status`, `info`, `text`, `search`, `diff` | read | runs | runs | runs |
| `render`, `transform`, `annotate`, `form` | write | runs | asks | refused |
| `export` | export | runs | asks | refused |
| `redact` | delete, `effect: "ask"` | asks | asks | refused |

## How a write asks

A write is a planning read and a commit. `plan_render` previews `output`, `changes`, `cost` and `trust`, and the same
holds for `plan_transform`, `plan_export`, `plan_annotate`, `plan_form` and `plan_redact`. The commit method receives
that stored plan as `call.plan` and writes only what the preview showed, so a preview that already names an existing
destination says `Overwrites existing file "…".`, and a redaction preview lists every text, pattern kind, regular
expression and area it will remove.

Under `ask-changes` the person confirms the plan; under `read-only` the call is refused. `redact` asks the person even
under `all`, because an irreversible change is never made without a confirmation.

## Permissions

The plugin declares no OpenCode scope of its own and no accounts: every method declares `accounts: "none"`, and
`status` always answers `accounts: []`. The generated rules cover every method for the plugin's own actions
(`pdf.status`, `pdf.info` and so on), and `redact` is the only method whose generated rule is `ask` at `all`.
