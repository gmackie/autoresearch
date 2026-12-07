import { Schema } from "effect";
import { asJson, canonicalJson, digest, immutable, invariant } from "../domain/canonical.js";
import type { Digest, JsonValue } from "../domain/types.js";

/** Inspected source revision, not a claim about the currently deployed runner or core. */
export const AUTOLAB_COMPATIBILITY_SOURCE = immutable({
  repository: "gmackie/gentrellis",
  commit: "779ddb79991fbc575c0747b649d861c634077ce4",
  runner: { path: "appliance/gpu-agent/gentrellis_gpu_agent.py", blob: "5c6cdaa8ebf5d53640d0577b1b220093ce0760c8" },
  routes: { path: "backend/routes/research.py", blob: "2e2217d43f4358a6400407a7f93d350be4e74946" },
  registry: "appliance/gpu-agent/runners.example.json",
  documentedBackend: "https://llm.gentrellis.com",
});

const PROFILES = immutable({
  "dronesplat-nvs": { environmentPath: "/home/macki/autolab-envs/dronesplat-autolab", projectPath: "/home/macki/autolab-core", allowNetwork: false, timeoutSeconds: 7200 },
  protocolgym: { environmentPath: "/home/macki/autolab-envs/protocolgym", projectPath: "/home/macki/autolab-core", allowNetwork: false, timeoutSeconds: 7200 },
});
export type AutolabEnvironment = keyof typeof PROFILES;
const RequestSchema = Schema.Struct({
  environment: Schema.Literals(["dronesplat-nvs", "protocolgym"]),
  baseline: Schema.Boolean,
  hypothesis: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000))),
  priority: Schema.optionalKey(Schema.Finite.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 1000 }))),
});
const decode = Schema.decodeUnknownSync(RequestSchema, { onExcessProperty: "error" });
export interface AutolabCompatibilityPlan {
  readonly version: "autoresearch.autolab.compatibility.v1";
  readonly source: typeof AUTOLAB_COMPATIBILITY_SOURCE;
  readonly environment: AutolabEnvironment;
  readonly request: { readonly method: "POST"; readonly path: "/v1/research/runs"; readonly body: { readonly env: AutolabEnvironment; readonly baseline: boolean; readonly hypothesis?: string; readonly priority: number } };
  readonly runnerPreview: { readonly argv: readonly string[]; readonly cwd: string; readonly allowNetwork: false; readonly timeoutSeconds: number; readonly expectedRecordPath: string };
  readonly provenance: { readonly sharedCoreRecovered: false; readonly coreRevision: null; readonly deployedRunnerRevisionVerified: false; readonly exactCandidateBindingVerified: false };
  readonly admission: { readonly dispatchAllowed: false; readonly endpoint: null; readonly blockers: readonly string[] };
  readonly digest: Digest;
}

/** Plan only. No HTTP client, subprocess, shell, credential lookup or GPU dispatch. */
export async function prepareAutolabCompatibilityPlan(raw: unknown): Promise<AutolabCompatibilityPlan> {
  canonicalJson(raw);
  const input = decode(raw);
  invariant(input.baseline ? input.hypothesis === undefined : Boolean(input.hypothesis?.trim()), "autolab_hypothesis", "Baseline has no hypothesis; a run requires a nonblank hypothesis");
  const profile = PROFILES[input.environment];
  const argv = ["uv", "run", "--project", profile.projectPath, "autolab", input.baseline ? "baseline" : "run", "--env", profile.environmentPath];
  if (!input.baseline) argv.push("-H", input.hypothesis!);
  const body = { env: input.environment, baseline: input.baseline, ...(input.baseline ? {} : { hypothesis: input.hypothesis! }), priority: input.priority ?? 100 };
  const value = {
    version: "autoresearch.autolab.compatibility.v1" as const,
    source: AUTOLAB_COMPATIBILITY_SOURCE,
    environment: input.environment,
    request: { method: "POST" as const, path: "/v1/research/runs" as const, body },
    runnerPreview: { argv, cwd: profile.environmentPath, allowNetwork: false as const, timeoutSeconds: profile.timeoutSeconds, expectedRecordPath: `${profile.environmentPath}/autolab/results/experiments.jsonl` },
    provenance: { sharedCoreRecovered: false as const, coreRevision: null, deployedRunnerRevisionVerified: false as const, exactCandidateBindingVerified: false as const },
    admission: { dispatchAllowed: false as const, endpoint: null, blockers: [
      "The shared Autolab core source, immutable revision and executable artifacts have not been recovered.",
      "The documented Gentrellis endpoint and registered environment configuration have not been verified against the deployed service.",
      "The existing manual run API does not bind an immutable candidate, evaluator or suite digest; the runner syncs origin's default branch.",
      "Per-attempt idempotency, conservative total-cost reservation and authenticated result binding require an execution gateway before dispatch.",
    ] },
  };
  return immutable({ ...value, digest: await digest(value) });
}

export interface AutolabExternalObservation {
  readonly version: "autoresearch.autolab.observation.v1";
  readonly inspectedRunnerSourceRevision: string;
  readonly experimentId: string;
  readonly externalDecision: "baseline" | "promoted" | "rejected" | "invalid" | "error";
  readonly record: JsonValue;
  readonly evidenceClass: "external-unverified";
  readonly confirmationStatus: "not_requested";
  readonly releaseEligible: false;
  readonly costStatus: "unknown";
  readonly digest: Digest;
}
/** Preserve a runner record as an observation. It cannot produce a local EvaluatorResult. */
export async function captureAutolabRunnerObservation(raw: unknown): Promise<AutolabExternalObservation> {
  const encoded = canonicalJson(raw);
  invariant(new TextEncoder().encode(encoded).byteLength <= 262_144, "autolab_record_too_large", "Autolab observation exceeds the 256 KiB adapter boundary");
  const envelope = asJson(raw);
  invariant(envelope !== null && typeof envelope === "object" && !Array.isArray(envelope), "autolab_record", "Expected the runner completion object");
  const outer = envelope as { readonly [key: string]: JsonValue };
  const result = outer.result;
  invariant(result !== null && typeof result === "object" && !Array.isArray(result), "autolab_record", "Runner completion has no result object");
  const record = (result as { readonly [key: string]: JsonValue }).record;
  invariant(record !== null && typeof record === "object" && !Array.isArray(record), "autolab_record", "Runner completion has no experiment record");
  const fields = record as { readonly [key: string]: JsonValue };
  const experimentId = fields.experiment_id;
  invariant(typeof experimentId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(experimentId), "autolab_record", "Experiment identity is invalid");
  invariant(!experimentId.endsWith(".promo") && fields.result !== "promotion_pass" && fields.result !== "promotion_fail", "autolab_confirmation_withheld", "Independent promotion records are outside this development-observation adapter");
  const externalDecision = fields.result;
  invariant(typeof externalDecision === "string" && ["baseline", "promoted", "rejected", "invalid", "error"].includes(externalDecision), "autolab_unknown_decision", "Unrecognized Autolab decision requires protocol review");
  const value = { version: "autoresearch.autolab.observation.v1" as const, inspectedRunnerSourceRevision: AUTOLAB_COMPATIBILITY_SOURCE.commit, experimentId, externalDecision: externalDecision as AutolabExternalObservation["externalDecision"], record, evidenceClass: "external-unverified" as const, confirmationStatus: "not_requested" as const, releaseEligible: false as const, costStatus: "unknown" as const };
  return immutable({ ...value, digest: await digest(value) });
}
