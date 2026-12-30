# Access

`access` is the plugin's policy setting. It has three levels, and the default is `all`.

| Level | Runs a read | Runs a mutating call |
|---|---|---|
| `all` | yes | yes, under your OpenCode permission rules |
| `ask-changes` | yes | asks the person first |
| `read-only` | yes | no |

Pdf declares eleven read methods: five reads (`status`, `info`, `text`, `search`, `diff`) and six read-only `plan_*`
previews. The six commit methods are `render`, `transform`, `export`, `annotate`, `form` and `redact`. All six commits
are mutating: `render`, `transform`, `annotate` and `form` are class `write`, `export` is class `export`, and `redact`
is class `delete`. Under `all` every non-denied method runs by default under the person's OpenCode permission rules, so
adding an `ask` or `deny` rule narrows a tool. Under `ask-changes` the person confirms every mutating call, and under
`read-only` every mutating call is refused with `PERMISSION_DENIED` without a prompt. Every read runs at all three
levels. A manifest `effect: "deny"` is always off.

`redact` permanently destroys content, so its method is class `delete`, its action declares
`effects: ["irreversible"]` and `reversible: false`, and it follows the same access rules as every other mutating
method. The other five actions declare `effects: ["local"]` and `reversible: false`, because no tested undo action is
exposed.

| Method | Class | Under `all` | Under `ask-changes` | Under `read-only` |
|---|---|---|---|---|
| `status`, `info`, `text`, `search`, `diff` and `plan_*` | read | runs | runs | runs |
| `render`, `transform`, `export`, `annotate`, `form` | write / export | runs under your rules | asks | refused |
| `redact` | delete | runs under your rules | asks | refused |

## How a write asks

A write is a planning read and a commit. `plan_render` previews `output`, `changes`, `cost` and `trust` without creating
or changing any file, and the same holds for `plan_transform`, `plan_export`, `plan_annotate`, `plan_form` and
`plan_redact`. The commit method receives that stored plan as `call.plan` and writes only what the preview showed, so a
preview that already names an existing destination says `Overwrites existing file "...".`, and a redaction preview lists
every text, pattern kind, regular expression, area and find match id it will remove. If the person declines or the host
refuses the commit, the commit does not run and no output appears.

Under `ask-changes` the host asks before every mutating call; under `read-only` the call is refused with no prompt.
Under `all` a method runs under the person's OpenCode permission rules, and an explicit `ask` or `deny` rule or a
manifest `effect: "deny"` still applies.

## Permissions and sign-in

The plugin declares no OpenCode scope of its own and no accounts: every method declares `accounts: "none"`, the
presentation sidecar omits `connection`, and `status` always answers `accounts: []`. No sign-in is shown. The
generated rules cover every method for the plugin's own actions (`pdf.status`, `pdf.info` and so on): they allow every
method under `all`, ask for mutating methods under `ask-changes`, and deny mutating methods under `read-only`. The
person's own OpenCode rules are applied after them and can narrow any tool.
