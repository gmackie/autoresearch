# Immutable owned retrieval evaluator

`owned-retrieval-v1.mjs` is a generated, immutable evaluator capsule. Its 46
declarations are the dependency closure of the owned evaluator, dataset manifest,
paired analysis and original corpus in the previously deployed Worker. The
extractor copies function declarations and expressions verbatim; it does not
parse and print, rename, format or minify their bodies.

The old evaluator measures implementation identity using `Function.toString()`.
Rebundling application code can therefore change its recorded harness digest even
when the ranking logic has not changed. The capsule remains a separate ES module
in every backend build. It still calculates and verifies its original environment
at runtime; there is no digest substitution or acceptance of an alternate hash.

| Identity | Value |
| --- | --- |
| Source commit | `5f08e1d554210c8788de9fd481dc02d6927cfb1d` |
| Source Worker digest | `sha256:3afed61ce9eb6754d5fb67ec09f7ab0c1ccf3741e74d87796704bc2827443ec4` |
| Harness digest | `sha256:1f451c65032481b2538e80fc6ab9fffff57fee28c685b3b01ff6aca07d0bdba0` |

The adjacent JSON manifest records the capsule hash and every original source
range and range hash. Reproduce it with:

```sh
node scripts/extract-evaluator-capsule.mjs scripts/fixtures/runtime-before-system-links.mjs
npm run check:evaluator
```

`backend/scientific.js` validates the current scientific contract, including its
optional linked identities, before invoking this capsule. The capsule independently
checks the full evaluator environment, dataset and candidate. Historical unlinked
evaluation artifacts are returned unchanged. New linked contracts add their
context digest to a newly hashed evidence artifact outside the capsule.

Build the backend with `npm run build:backend`. Upload the exact ES modules listed
by `dist/runtime/manifest.json`: `worker.js` and
`evaluators/owned-retrieval-v1.mjs`. Do not upload a separately rebundled single-file
version. The example Wrangler configuration disables bundling and discovers the
additional evaluator module. `npm run check:upgrade-workerd` loads the exact old
Worker fixture, persists real SQLite state and verifies old contract/evidence
continuity under both minified and unminified new application builds.

Changes to the evaluator require a new versioned capsule and explicit contract
selection. Do not edit this version in place or reinterpret its historical pins.
