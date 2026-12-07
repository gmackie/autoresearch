import { DurableObject } from "cloudflare:workers";
import { assertCampaign } from "../domain/campaign.js";
import { completeAttempt } from "../domain/attempts.js";
import { markCostUnknown, releaseUndispatchedBudget, settleBudget, withBudgetSummary } from "../domain/budget.js";
import { canonicalJson } from "../domain/canonical.js";
import { prepareAtlasFixtureTrial, dispatchAtlasFixtureTrial, completeAtlasFixtureTrial } from "../domain/atlas.js";
import type { CampaignSnapshot, EvaluatorResult } from "../domain/types.js";
import type { DispatchMessage, Env } from "../env.js";
import { requireCondition } from "../errors.js";
import { validateEvaluation } from "../domain/evaluation.js";
import { putSealedArtifact, readSealedArtifact } from "../artifacts.js";

type StoredCampaign = { snapshot: string; revision: number; generation: number };
export type CampaignAction = "start" | "pause" | "resume" | "cancel" | "confirm";

/** SQLite is authoritative. D1 is an asynchronously repairable read projection. */
export class CampaignCoordinator extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS campaign (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), snapshot TEXT NOT NULL, revision INTEGER NOT NULL, generation INTEGER NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS attempt_leases (attempt_id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL)");
  }
  private stored(): StoredCampaign | undefined { return this.ctx.storage.sql.exec<StoredCampaign>("SELECT snapshot, revision, generation FROM campaign WHERE singleton = 1").toArray()[0]; }
  private get(): CampaignSnapshot {
    const row = this.stored();
    requireCondition(row, "campaign_not_found", "Campaign was not found.", 404);
    return JSON.parse(row.snapshot) as CampaignSnapshot;
  }
  private enqueue(id: string, kind: string, payload: unknown): void {
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO outbox(id,kind,payload) VALUES(?,?,?)", id, kind, JSON.stringify(payload));
  }
  private async save(snapshot: CampaignSnapshot, expectedRevision: number, generation?: number, dispatch?: DispatchMessage, lease?: { attemptId: string; workflowId: string }): Promise<CampaignSnapshot> {
    const current = this.stored();
    requireCondition(current?.revision === expectedRevision, "concurrent_update", "Campaign changed while this operation was being prepared; retry.", 409);
    const revision = expectedRevision + 1;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("UPDATE campaign SET snapshot=?,revision=?,generation=? WHERE singleton=1", JSON.stringify(snapshot), revision, generation ?? current.generation);
      this.enqueue(`projection:${revision}`, "project", { snapshot, revision });
      if (dispatch) this.enqueue(`dispatch:${generation}`, "dispatch", dispatch);
      if (lease) this.ctx.storage.sql.exec("INSERT INTO attempt_leases VALUES(?,?)", lease.attemptId, lease.workflowId);
      for (const attempt of snapshot.attempts) {
        if (attempt.terminal?.disposition === "cancelled" || attempt.terminal?.disposition === "unknown") {
          const reference = `${attempt.terminal.disposition}:${attempt.id}:${attempt.dispatchedAt ? "reconcile" : "undispatched"}`;
          this.enqueue(`stop-budget:${attempt.id}`, "stop-budget", { id: attempt.id, neverDispatched: !attempt.dispatchedAt, reference });
        }
      }
    });
    await this.ctx.storage.setAlarm(Date.now() + 100);
    return snapshot;
  }
  private async initialize(snapshot: CampaignSnapshot): Promise<CampaignSnapshot> {
    await assertCampaign(snapshot);
    await putSealedArtifact(this.env.EVIDENCE, snapshot.contract);
    const existing = this.stored();
    if (existing) {
      const value = JSON.parse(existing.snapshot) as CampaignSnapshot;
      const spec = (v: CampaignSnapshot) => ({ id: v.id, name: v.name, source: v.source, approvedIntentRef: v.approvedIntentRef, contract: v.contract, evidenceMode: v.evidenceMode, maxTrials: v.search.maxTrials, strategy: v.search.strategy, budget: { limit: v.budget.limitMicrousd, holdback: v.budget.confirmationHoldbackMicrousd } });
      requireCondition(canonicalJson(spec(value)) === canonicalJson(spec(snapshot)), "idempotency_conflict", "Campaign identity already belongs to another specification.", 409);
      await this.ctx.storage.setAlarm(Date.now() + 100);
      return value;
    }
    requireCondition(snapshot.evidenceMode === "fixture" && snapshot.status === "draft", "live_admission_unavailable", "Live campaigns require a configured trusted execution and evaluator admission path.", 409);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("INSERT INTO campaign VALUES(1,?,1,0)", JSON.stringify(snapshot));
      this.enqueue("projection:1", "project", { snapshot, revision: 1 });
    });
    await this.ctx.storage.setAlarm(Date.now() + 100);
    return snapshot;
  }
  private async action(action: CampaignAction, dispatch = true): Promise<CampaignSnapshot> {
    const row = this.stored();
    requireCondition(row, "campaign_not_found", "Campaign was not found.", 404);
    const snapshot = JSON.parse(row.snapshot) as CampaignSnapshot;
    const now = new Date().toISOString();
    if (action === "confirm") {
      requireCondition(snapshot.evidenceMode === "live", "fixture_not_confirmable", "Fixture evidence cannot earn release clearance. Configure a live suite and independent Verify evaluator first.", 409);
      throw new Error("Live confirmation admission is not configured");
    }
    if ((action === "start" && snapshot.status === "running") || (action === "pause" && snapshot.status === "paused") || (action === "cancel" && snapshot.status === "cancelled")) return snapshot;
    if (action === "start" || action === "resume") {
      requireCondition(action === "start" ? snapshot.status === "draft" : snapshot.status === "paused", "invalid_transition", `Cannot ${action} a ${snapshot.status} campaign.`, 409);
      requireCondition(snapshot.search.strategy === "bounded-policy", "optimizer_unconfigured", "GEPA requires a configured isolated optimizer and model credentials. Use the bounded fixture strategy for this pilot.", 409);
      const generation = row.generation + 1;
      const next: CampaignSnapshot = { ...snapshot, status: "running", updatedAt: now, events: [...snapshot.events, { id: `${snapshot.id}:run:${generation}`, at: now, type: `campaign.${action}`, message: action === "resume" ? "Campaign resumed with the same frozen contract" : "Campaign execution admitted" }] };
      const message: DispatchMessage | undefined = dispatch ? { version: "autoresearch.dispatch.v1", campaignId: snapshot.id, workflowId: `${snapshot.id}-run-${generation}` } : undefined;
      return this.save(next, row.revision, generation, message);
    }
    requireCondition(snapshot.status === "draft" || snapshot.status === "running" || snapshot.status === "paused", "invalid_transition", `Cannot ${action} a terminal campaign.`, 409);
    if (action === "pause") {
      requireCondition(snapshot.status === "running", "invalid_transition", "Only a running campaign can be paused.", 409);
      return this.save({ ...snapshot, status: "paused", updatedAt: now, events: [...snapshot.events, { id: `${snapshot.id}:pause:${row.revision}`, at: now, type: "campaign.paused", message: "New dispatch stopped; an in-flight evaluator may finish and record evidence" }] }, row.revision);
    }
    let budget = snapshot.budget;
    const attempts = snapshot.attempts.map((attempt) => {
      if (attempt.state === "terminal") return attempt;
      for (const reservation of budget.reservations.filter((r) => r.attemptId === attempt.id && r.status === "reserved")) {
        budget = withBudgetSummary(attempt.state === "reserved" ? releaseUndispatchedBudget(budget, reservation.id, { neverDispatched: true, reference: `cancel:${attempt.id}:undispatched` }) : markCostUnknown(budget, reservation.id, `cancel:${attempt.id}:reconcile`));
      }
      return completeAttempt(attempt, { disposition: "cancelled", at: now, evidenceDigest: null, providerResponseIds: [], reason: "Owner cancelled campaign; late evidence cannot change selection" });
    });
    return this.save({ ...snapshot, status: "cancelled", updatedAt: now, attempts, budget, candidates: snapshot.candidates.map((c) => c.status === "running" || c.status === "proposed" ? { ...c, status: "inconclusive" as const } : c), trials: snapshot.trials.map((t) => t.status === "pending" || t.status === "running" ? { ...t, status: "inconclusive" as const } : t), events: [...snapshot.events, { id: `${snapshot.id}:cancel`, at: now, type: "campaign.cancelled", message: "Dispatch stopped and active attempts cancelled; unknown charges remain reserved until reconciliation" }] }, row.revision);
  }
  private async prepare(index: number, now: string, workflowId: string) {
    const row = this.stored(); requireCondition(row, "campaign_not_found", "Campaign was not found.", 404);
    const snapshot = JSON.parse(row.snapshot) as CampaignSnapshot;
    requireCondition(this.isRunCurrent(workflowId), "stale_workflow", "A newer workflow generation owns dispatch.", 409);
    requireCondition(snapshot.status === "running", "campaign_stopped", "Campaign is not running.", 409);
    const prepared = await prepareAtlasFixtureTrial(snapshot, index, now);
    if (canonicalJson(prepared.snapshot) !== canonicalJson(snapshot)) await this.save(prepared.snapshot, row.revision);
    return { candidate: prepared.candidate, trial: prepared.trial, attempt: prepared.attempt, snapshot: prepared.snapshot };
  }
  private async dispatch(attemptId: string, now: string, workflowId: string) {
    const row = this.stored(); requireCondition(row, "campaign_not_found", "Campaign was not found.", 404);
    const snapshot = JSON.parse(row.snapshot) as CampaignSnapshot;
    requireCondition(this.isRunCurrent(workflowId), "stale_workflow", "A newer workflow generation owns dispatch.", 409);
    requireCondition(snapshot.status === "running", "campaign_stopped", "Campaign is not running.", 409);
    const previous = snapshot.attempts.find((a) => a.id === attemptId);
    requireCondition(previous, "attempt_not_found", "Attempt was not allocated.", 409);
    const lease = this.ctx.storage.sql.exec<{ workflow_id: string }>("SELECT workflow_id FROM attempt_leases WHERE attempt_id=?", attemptId).toArray()[0];
    if (previous.state !== "reserved") return { snapshot, attempt: previous, execute: previous.state !== "terminal" && lease?.workflow_id === workflowId };
    const prepared = dispatchAtlasFixtureTrial(snapshot, attemptId, now);
    if (canonicalJson(prepared.snapshot) !== canonicalJson(snapshot)) await this.save(prepared.snapshot, row.revision, undefined, undefined, { attemptId, workflowId });
    return { ...prepared, execute: true };
  }
  private async accept(result: EvaluatorResult, now: string, workflowId: string): Promise<CampaignSnapshot> {
    const row = this.stored(); requireCondition(row, "campaign_not_found", "Campaign was not found.", 404);
    const snapshot = JSON.parse(row.snapshot) as CampaignSnapshot;
    const lease = this.ctx.storage.sql.exec<{ workflow_id: string }>("SELECT workflow_id FROM attempt_leases WHERE attempt_id=?", result.attemptId).toArray()[0];
    requireCondition(lease?.workflow_id === workflowId, "unowned_attempt", "Only the assigned execution may complete this attempt.", 409);
    const trial = snapshot.trials.find((t) => t.manifest.id === result.trialId);
    requireCondition(trial, "missing_trial", "Result was not allocated by this campaign.", 409);
    await validateEvaluation(trial.manifest, result, snapshot.contract.evaluator.id, result.attemptId);
    const persisted = await readSealedArtifact(this.env.EVIDENCE, result.digest);
    requireCondition(canonicalJson(persisted) === canonicalJson(result), "evidence_mismatch", "Terminal result must match durable canonical evidence.", 409);
    const candidate = snapshot.candidates.find((c) => c.digest === result.candidateDigest);
    requireCondition(candidate, "missing_candidate", "Candidate must be allocated before completion.", 409);
    const [storedTrial, storedPolicy] = await Promise.all([readSealedArtifact(this.env.EVIDENCE, trial.manifest.digest), readSealedArtifact(this.env.EVIDENCE, candidate.artifactDigest)]);
    requireCondition(canonicalJson(storedTrial) === canonicalJson(trial.manifest) && canonicalJson(storedPolicy) === canonicalJson({ format: "atlas-policy.v1", policy: candidate.parameters, digest: candidate.artifactDigest }), "incomplete_evidence", "Trial and exact policy artifact must be durable before completion.", 409);
    const existing = snapshot.evidence.find((e) => e.attemptId === result.attemptId);
    if (existing) { requireCondition(existing.digest === result.digest, "idempotency_conflict", "Attempt already has different evidence.", 409); return snapshot; }
    // A stopped campaign retains late evidence, without rewriting a terminal outcome or incumbent.
    if (snapshot.status === "cancelled" || snapshot.status === "failed") {
      const reservation = snapshot.budget.reservations.find((r) => r.id === result.attemptId);
      const budget = reservation?.status === "unknown" ? withBudgetSummary(settleBudget(snapshot.budget, result.attemptId, 0, result.digest)) : snapshot.budget;
      return this.save({ ...snapshot, budget, updatedAt: now, evidence: [...snapshot.evidence, result], events: [...snapshot.events, { id: `${result.attemptId}:late-evidence`, at: now, type: "attempt.late_evidence", message: "Late fixture evidence retained and known zero provider cost reconciled; terminal selection remains unchanged", evidenceDigest: result.digest }] }, row.revision);
    }
    const next = await completeAtlasFixtureTrial(snapshot, result, now);
    if (canonicalJson(next) === canonicalJson(snapshot)) return snapshot;
    return this.save(next, row.revision);
  }
  private async finish(workflowId: string): Promise<CampaignSnapshot> {
    const row = this.stored(); requireCondition(row, "campaign_not_found", "Campaign was not found.", 404);
    const snapshot = JSON.parse(row.snapshot) as CampaignSnapshot;
    requireCondition(this.isRunCurrent(workflowId), "stale_workflow", "A newer workflow generation owns completion.", 409);
    if (snapshot.status !== "running") return snapshot;
    requireCondition(snapshot.trials.length === snapshot.search.maxTrials && snapshot.trials.every((t) => t.status === "completed"), "incomplete_campaign", "Every allocated fixture trial must have durable evidence before completion.", 409);
    const now = new Date().toISOString();
    return this.save({ ...snapshot, status: "completed", updatedAt: now, events: [...snapshot.events, { id: `${snapshot.id}:completed`, at: now, type: "campaign.completed", message: "Bounded fixture search completed; independent live confirmation remains required" }] }, row.revision);
  }
  read(): string { return JSON.stringify(this.get()); }
  isRunCurrent(workflowId: string): boolean { const row = this.stored(); return !!row && workflowId === `${(JSON.parse(row.snapshot) as CampaignSnapshot).id}-run-${row.generation}`; }
  async create(snapshot: string): Promise<string> { return JSON.stringify(await this.initialize(JSON.parse(snapshot) as CampaignSnapshot)); }
  async command(action: CampaignAction, dispatch = true): Promise<string> { return JSON.stringify(await this.action(action, dispatch)); }
  async prepareStep(index: number, now: string, workflowId: string): Promise<string> { return JSON.stringify(await this.prepare(index, now, workflowId)); }
  async dispatchStep(attemptId: string, now: string, workflowId: string): Promise<string> { return JSON.stringify(await this.dispatch(attemptId, now, workflowId)); }
  async acceptResult(result: string, now: string, workflowId: string): Promise<string> { return JSON.stringify(await this.accept(JSON.parse(result) as EvaluatorResult, now, workflowId)); }
  async finishRun(workflowId: string): Promise<string> { return JSON.stringify(await this.finish(workflowId)); }
  async noteFailure(reason: string, workflowId: string): Promise<void> {
    const row = this.stored(); if (!row) return;
    if (!this.isRunCurrent(workflowId)) return;
    const snapshot = JSON.parse(row.snapshot) as CampaignSnapshot;
    if (snapshot.status !== "running") return;
    const now = new Date().toISOString();
    let budget = snapshot.budget;
    const attempts = snapshot.attempts.map((attempt) => {
      if (attempt.state === "terminal") return attempt;
      const reserved = attempt.state === "reserved";
      const reference = `failure:${attempt.id}:${reserved ? "undispatched" : "reconcile"}`;
      for (const reservation of budget.reservations.filter((r) => r.attemptId === attempt.id && r.status === "reserved")) budget = withBudgetSummary(reserved ? releaseUndispatchedBudget(budget, reservation.id, { neverDispatched: true, reference }) : markCostUnknown(budget, reservation.id, reference));
      return completeAttempt(attempt, { disposition: reserved ? "cancelled" : "unknown", at: now, evidenceDigest: null, providerResponseIds: [], reason: "Workflow failed; dispatched outcomes require reconciliation" });
    });
    await this.save({ ...snapshot, attempts, budget, candidates: snapshot.candidates.map((c) => c.status === "running" || c.status === "proposed" ? { ...c, status: "inconclusive" as const } : c), trials: snapshot.trials.map((t) => t.status === "pending" || t.status === "running" ? { ...t, status: "inconclusive" as const } : t), status: "failed", updatedAt: now, events: [...snapshot.events, { id: `${snapshot.id}:failure:${row.revision}`, at: now, type: "campaign.failed", message: reason.slice(0, 200) }] }, row.revision);
  }
  async flushOutbox(): Promise<void> {
    const rows = this.ctx.storage.sql.exec<{ id: string; kind: string; payload: string }>("SELECT id,kind,payload FROM outbox ORDER BY rowid LIMIT 25").toArray();
    for (const row of rows) {
      if (row.kind === "dispatch") await this.env.DISPATCH.send(JSON.parse(row.payload) as DispatchMessage);
      else if (row.kind === "stop-budget") {
        const value = JSON.parse(row.payload) as { id: string; neverDispatched: boolean; reference: string };
        await this.env.BUDGETS.getByName("account").stop(value.id, value.neverDispatched, value.reference);
      } else if (row.kind === "project") {
        const { snapshot, revision } = JSON.parse(row.payload) as { snapshot: CampaignSnapshot; revision: number };
        await this.env.PROJECTIONS.prepare("INSERT INTO campaigns(id,snapshot,revision,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,revision=excluded.revision,updated_at=excluded.updated_at WHERE excluded.revision > campaigns.revision").bind(snapshot.id, JSON.stringify(snapshot), revision, snapshot.updatedAt).run();
      }
      this.ctx.storage.sql.exec("DELETE FROM outbox WHERE id=?", row.id);
    }
    if (this.ctx.storage.sql.exec<{ count: number }>("SELECT COUNT(*) AS count FROM outbox").one().count) await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
  async alarm(): Promise<void> {
    try { await this.flushOutbox(); }
    catch { await this.ctx.storage.setAlarm(Date.now() + 30_000); throw new Error("Durable outbox delivery will retry"); }
  }
}
