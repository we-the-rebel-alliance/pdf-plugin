# Contributing

This repository is an OpenCode plugin on
[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v0.0.0-beta.2. See [AGENTS.md](AGENTS.md) for the
working guide.

## Set up and check

```sh
npm ci --ignore-scripts
npm run check
```

`dist/index.js` is committed so tags install without a build step. Run `npm run bundle` after modifying `src/` and
commit the updated bundle.
