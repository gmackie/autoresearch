import { Schema } from "effect";

export const IdentifierSchema = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/));
export const DigestSchema = Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/));
export const CountSchema = Schema.Finite.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER));
export const PositiveCountSchema = CountSchema.check(Schema.isGreaterThan(0));
export const ProbabilitySchema = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
export const EvidenceModeSchema = Schema.Literals(["fixture", "live"]);
export const EvaluationContractInputSchema = Schema.Struct({
  version: Schema.Literal("autoresearch.contract.v1"),
  suite: Schema.Struct({ id: IdentifierSchema, split: Schema.Literals(["development", "selection"]), caseIds: Schema.Array(IdentifierSchema), datasetDigest: DigestSchema }),
  evaluator: Schema.Struct({ id: IdentifierSchema, version: Schema.NonEmptyString, digest: DigestSchema }),
  environmentDigest: DigestSchema,
  evidenceMode: EvidenceModeSchema,
  mutablePaths: Schema.Array(Schema.NonEmptyString),
  objective: Schema.Struct({ minSuccessRate: ProbabilitySchema, minImprovement: ProbabilitySchema, maxCriticalViolations: Schema.Literal(0) }),
  attemptPolicy: Schema.Struct({ maxAttempts: PositiveCountSchema, maxDurationMs: PositiveCountSchema }),
});
export const CampaignInputSchema = Schema.Struct({
  id: IdentifierSchema,
  name: Schema.NonEmptyString,
  approvedIntentRef: Schema.NonEmptyString,
  source: Schema.Struct({ repository: Schema.NonEmptyString, revision: Schema.NonEmptyString }),
  contract: EvaluationContractInputSchema,
  budget: Schema.Struct({ limitMicrousd: CountSchema, confirmationHoldbackMicrousd: CountSchema }),
  createdAt: Schema.NonEmptyString,
  search: Schema.Struct({ strategy: Schema.Literals(["bounded-policy", "gepa"]), maxTrials: PositiveCountSchema }),
});
export const CandidateInputSchema = Schema.Struct({
  id: IdentifierSchema,
  campaignId: IdentifierSchema,
  parentDigest: Schema.NullOr(DigestSchema),
  sourceRevision: Schema.NonEmptyString,
  artifactDigest: DigestSchema,
  behaviorDigest: DigestSchema,
  model: Schema.Struct({ provider: Schema.NonEmptyString, name: Schema.NonEmptyString, revision: Schema.NonEmptyString, revisionKind: Schema.Literals(["pinned", "alias", "fixture"]) }),
  mutationPaths: Schema.Array(Schema.NonEmptyString),
  parameters: Schema.Unknown,
  hypothesis: Schema.NonEmptyString,
});
export const CaseResultSchema = Schema.Struct({
  caseId: IdentifierSchema,
  slice: Schema.NonEmptyString,
  outcome: Schema.Literals(["success", "failure", "error", "invalid", "cancelled", "unknown"]),
  criticalViolations: Schema.Array(Schema.NonEmptyString),
  toolCalls: CountSchema,
  durationMs: CountSchema,
  spendMicrousd: CountSchema,
  feedback: Schema.String,
});
/** Strict at every object depth; never silently drop an unrecognized policy field. */
export const decodeCampaignInput = Schema.decodeUnknownSync(CampaignInputSchema, { onExcessProperty: "error" });
export const decodeEvaluationContractInput = Schema.decodeUnknownSync(EvaluationContractInputSchema, { onExcessProperty: "error" });
export const decodeCandidateInput = Schema.decodeUnknownSync(CandidateInputSchema, { onExcessProperty: "error" });
export const decodeCaseResult = Schema.decodeUnknownSync(CaseResultSchema, { onExcessProperty: "error" });
