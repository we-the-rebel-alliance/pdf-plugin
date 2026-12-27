# Access

`access` is the plugin's ceiling. It has three levels, and the default is `all`.

| Level | Runs a read | Runs a write |
|---|---|---|
| `all` | yes | yes |
| `ask-changes` | yes | asks the person first |
| `read-only` | yes | no |

Pdf declares eleven read methods: five reads (`status`, `info`, `text`, `search`, `diff`) and six read-only `plan_*`
previews. The six commit methods are `render`, `transform`, `export`, `annotate`, `form` and `redact`. Four commits
(`render`, `transform`, `annotate`, `form`) are class `write` and follow `access`; `export` is class `export` and
declares `effect: "ask"` because an export copies content to a new workspace file and needs explicit confirmation.
Under `all` the four plain writes run while `export` asks, under `ask-changes` the person confirms every write, and
under `read-only` every write is refused with `PERMISSION_DENIED`. Every read runs at all three levels.

`redact` is different. It permanently destroys content, so its method is class `delete`, its action declares
`effects: ["irreversible"]` and `reversible: false`, and its method declares `effect: "ask"`. That narrows every level:
under `all` and under `ask-changes` the person confirms the plan before the commit runs, and under `read-only` the
commit is refused. The other five actions declare `effects: ["local"]` and `reversible: false`, because no tested undo
action is exposed.

| Method | Class | Under `all` | Under `ask-changes` | Under `read-only` |
|---|---|---|---|---|
| `status`, `info`, `text`, `search`, `diff` | read | runs | runs | runs |
| `render`, `transform`, `annotate`, `form` | write | runs | asks | refused |
| `export` | export, `effect: "ask"` | asks | asks | refused |
| `redact` | delete, `effect: "ask"` | asks | asks | refused |

## How a write asks

A write is a planning read and a commit. `plan_render` previews `output`, `changes`, `cost` and `trust` without creating
or changing any file, and the same holds for `plan_transform`, `plan_export`, `plan_annotate`, `plan_form` and
`plan_redact`. The commit method receives that stored plan as `call.plan` and writes only what the preview showed, so a
preview that already names an existing destination says `Overwrites existing file "...".`, and a redaction preview lists
every text, pattern kind, regular expression, area and find match id it will remove. If the person declines, the commit
does not run and no output appears.

Under `ask-changes` the person confirms the plan; under `read-only` the call is refused. `redact` and `export` ask the
person even under `all`, because irreversible changes and exports are never made without a confirmation.

## Permissions and sign-in

The plugin declares no OpenCode scope of its own and no accounts: every method declares `accounts: "none"`, the
presentation sidecar omits `connection`, and `status` always answers `accounts: []`. No sign-in is shown. The
generated rules cover every method for the plugin's own actions (`pdf.status`, `pdf.info` and so on), and `redact` and
`export` are the methods whose generated rule is `ask` at `all`.
