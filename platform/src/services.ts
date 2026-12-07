import { Context, Effect, Layer } from "effect";
import { createAtlasFixtureCampaign, ATLAS_FIXTURE_SUITE } from "./domain/atlas.js";
import { digest } from "./domain/canonical.js";
import type { CampaignSnapshot } from "./domain/types.js";
import type { CampaignAction } from "./runtime/campaign.js";
import type { Env } from "./env.js";
import { BUILD_INFO } from "./build-info.js";
import { PlatformError, platformError, requireCondition } from "./errors.js";

export interface CreateCampaignInput { readonly name: string; readonly suiteId: "atlas-fixture-v1"; readonly strategy: "bounded-policy" | "gepa"; readonly budgetUsd: 0; readonly maxTrials: number }

export class CampaignControl extends Context.Service<CampaignControl, {
  readonly list: () => Effect.Effect<readonly CampaignSnapshot[], PlatformError>;
  readonly get: (id: string) => Effect.Effect<CampaignSnapshot, PlatformError>;
  readonly create: (input: CreateCampaignInput, key: string) => Effect.Effect<CampaignSnapshot, PlatformError>;
  readonly action: (id: string, action: CampaignAction) => Effect.Effect<CampaignSnapshot, PlatformError>;
}>()("autoresearch/CampaignControl") {}

const attempt = <A>(f: () => Promise<A>): Effect.Effect<A, PlatformError> => Effect.tryPromise({ try: f, catch: platformError });
export const campaignControlLayer = (env: Env) => Layer.succeed(CampaignControl, CampaignControl.of({
  list: () => attempt(async () => {
    const result = await env.PROJECTIONS.prepare("SELECT snapshot FROM campaigns ORDER BY updated_at DESC LIMIT 100").all<{ snapshot: string }>();
    return result.results.map((row) => JSON.parse(row.snapshot) as CampaignSnapshot);
  }),
  get: (id) => attempt(async () => JSON.parse(await env.CAMPAIGNS.getByName(id).read()) as CampaignSnapshot),
  create: (input, key) => attempt(async () => {
    requireCondition(input.suiteId === ATLAS_FIXTURE_SUITE.id && input.budgetUsd === 0, "unsupported_campaign", "This deployment admits the zero-provider-spend Atlas fixture suite.");
    const id = `c-${(await digest({ key, owner: env.OWNER_EMAIL })).slice(7, 31)}`;
    const campaign = await createAtlasFixtureCampaign({ id, name: input.name, createdAt: new Date().toISOString(), maxTrials: input.maxTrials, strategy: input.strategy, source: { repository: "gmackie/autoresearch", revision: BUILD_INFO.revision }, evaluatorDigest: BUILD_INFO.evaluatorDigest, environmentDigest: BUILD_INFO.environmentDigest });
    const coordinator = env.CAMPAIGNS.getByName(id);
    const result = JSON.parse(await coordinator.create(JSON.stringify(campaign))) as CampaignSnapshot;
    await coordinator.flushOutbox();
    return result;
  }),
  action: (id, action) => attempt(async () => {
    const coordinator = env.CAMPAIGNS.getByName(id);
    // Validate externally visible errors before RPC serializes them.
    const current = JSON.parse(await coordinator.read()) as CampaignSnapshot;
    if (action === "confirm" && current.evidenceMode === "fixture") throw new PlatformError({ code: "fixture_not_confirmable", status: 409, message: "Fixture evidence cannot earn release clearance. A live suite and independent Verify evaluator are required." });
    const result = JSON.parse(await coordinator.command(action)) as CampaignSnapshot;
    await coordinator.flushOutbox();
    return result;
  }),
}));

export function runControl<A>(env: Env, operation: (control: CampaignControl["Service"]) => Effect.Effect<A, PlatformError>): Promise<A> {
  return Effect.runPromise(Effect.gen(function*() { const control = yield* CampaignControl; return yield* operation(control); }).pipe(Effect.provide(campaignControlLayer(env))));
}
