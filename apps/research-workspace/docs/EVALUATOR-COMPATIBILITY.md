# Preserving evaluator identity across releases

The owned retrieval evaluator is shipped as an immutable ES module. Backend releases must preserve that module's bytes. This prevents unrelated application edits from changing the evaluator identity used by existing scientific contracts.

## Why this is required

The original evaluator fingerprint hashes the source text of its scorer functions and their fixed lexical inputs. Whole-Worker identifier minification changes those function strings when unrelated imports and declarations change. The logic can be identical while its fingerprint changes, causing an existing experiment to reject further evaluation.

The December 10 release check reproduced this with the exact previous Worker and the proposed linked-context build. Dataset and scorer digests were identical, but the harness fingerprint changed. The downloaded deployed Worker was verified byte-for-byte against the archived source build before extracting the original evaluator.

| Artifact | Verified identity |
| --- | --- |
| Previous deployed Worker | `sha256:3afed61ce9eb6754d5fb67ec09f7ab0c1ccf3741e74d87796704bc2827443ec4` |
| Previous Site source commit | `5f08e1d554210c8788de9fd481dc02d6927cfb1d` |
| Preserved evaluator environment | `sha256:1f451c65032481b2538e80fc6ab9fffff57fee28c685b3b01ff6aca07d0bdba0` |
| Evaluator capsule | `backend/evaluators/owned-retrieval-v1.mjs` |
| Extraction provenance | `backend/evaluators/owned-retrieval-v1.json` |

The capsule contains the transitive evaluator declaration dependencies extracted by source ranges. Function declarations and expressions retain their original bytes and names. Its manifest records the source Worker hash, source commit, declaration ranges/hashes, allowed globals, capsule hash, and expected environment identity. It contains no Cloudflare classes, service bindings, network calls, or provider credentials.

## Build and deployment rules

Use `scripts/build-backend.mjs` for the backend release. The main Worker may be bundled and minified. The evaluator remains an external ES module copied without formatting, instrumentation, identifier changes, or rebundling. Upload every module emitted by that build, using its actual names and preserved bytes. Deploying only the main Worker is incomplete.

The portable Wrangler configuration disables automatic rebundling and discovers the emitted evaluator module. Do not point a routine Wrangler bundle at the raw backend entrypoint and assume it preserves the scientific fingerprint.

Existing contracts still verify their full original environment, dataset, baseline, and scorer identity. No historical digest is rewritten, accepted as equivalent to another hash, or waived. New linked contracts add provider context to the enclosing scientific contract and evidence; they use the same unchanged owned scoring implementation.

For a future evaluator change, create a new immutable version and keep the implementation required by existing contracts available. A deliberate scientific-version change is different from a routine application release. Never regenerate or overwrite the v1 capsule to make a mismatch disappear.

## Reproduce and verify

The repository retains the exact prior Worker as a compatibility-test fixture. `scripts/extract-evaluator-capsule.mjs` refuses a source Worker with any other hash and regenerates the source-range manifest and capsule. The extraction uses pinned parser tooling; it copies source slices rather than printing a new AST.

The upgrade regression runs the actual old Worker in workerd, creates durable measured state, records development and held-out evidence, and then restarts the same SQLite state under the new production module graph. It verifies stored artifact identities, re-evaluates the exact old candidate through an isolated test entrypoint, runs an old experiment awaiting its first evaluation, and runs a new linked experiment. The test entrypoint is not a production route, and external network requests are disabled.

This deliberate immutable fixture and capsule are versioned source artifacts. Disposable `dist` bundles, credentials, and runtime databases remain excluded from portable exports. Their inclusion does not authorize reuse of any deployment identity or provider access.
