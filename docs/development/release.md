# Release

A release is a `v<version>` tag on `master`. Prepare the version bump (`package.json`, `package-lock.json`,
`CHANGELOG.md`, `fixtures/conformance.json`, `dist/index.js`) in one `chore(release): prepare vX.Y.Z` pull request.

On a green `master` commit, run:

```sh
npx plugin-kit release <version>
```

`release.yml` packs the tarball, generates `conformance.json` via `plugin-kit conformance --json`, writes bare-filename
`SHA256SUMS`, and publishes the GitHub Release.
