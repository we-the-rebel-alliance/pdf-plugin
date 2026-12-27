# Accounts

`pdf-plugin` is a local workspace tools-only plugin with no external service sign-in or accounts. The manifest omits
`accounts`, every method declares `accounts: "none"`, the presentation sidecar omits `connection`, and `status` always
answers `accounts: []`. No credential, token or provider sign-in is requested or stored.

<!-- generated:accounts -->
<!-- /generated:accounts -->
