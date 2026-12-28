# Release

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`. Prepare the version (`0.0.0-beta.3`),
lockfile, `CHANGELOG.md`, `fixtures/conformance.json` and committed `dist/index.js` in one pull request.

You can also run:

```sh
npx plugin-kit release <version>
```

`release.yml` packs the tarball, generates `conformance.json` via `plugin-kit conformance --json`, writes bare-filename
`SHA256SUMS`, and publishes the GitHub Release. The beta release attaches only the packed plugin tarball,
`conformance.json` and `SHA256SUMS`; it attaches no Darkline CLI archive or binary and no OCR model file. Native assets
remain host-supplied and their pins, notices and limitations are recorded in `manifest/native-assets.json` and
`THIRD-PARTY-NOTICES.md`. No release workflow change is part of this boundary.
