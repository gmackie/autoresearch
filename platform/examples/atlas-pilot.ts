import { Effect } from "effect";
import { ATLAS_FIXTURE_SUITE, runAtlasFixturePilot } from "../src/domain/index.js";
const program = Effect.tryPromise({ try: () => runAtlasFixturePilot(), catch: (cause) => new Error("Fixture pilot failed", { cause }) });
const campaign = await Effect.runPromise(program);
process.stdout.write(`${JSON.stringify({ disclosure: ATLAS_FIXTURE_SUITE.disclosure, campaign }, null, 2)}\n`);
