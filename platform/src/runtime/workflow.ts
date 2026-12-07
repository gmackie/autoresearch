import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { createAtlasFixtureCampaign, evaluateAtlasFixtureCandidate, type PreparedAtlasTrial } from "../domain/atlas.js";
import type { CampaignSnapshot, ExecutionAttempt } from "../domain/types.js";
import { putSealedArtifact } from "../artifacts.js";
import { BUILD_INFO } from "../build-info.js";
import type { CampaignWorkflowParams, DispatchMessage, Env } from "../env.js";

/** Workflows owns transport retries; logical/physical attempt identity is persisted by the coordinator. */
export class CampaignWorkflow extends WorkflowEntrypoint<Env, CampaignWorkflowParams> {
  async run(event: WorkflowEvent<CampaignWorkflowParams>, step: WorkflowStep) {
    const coordinator = this.env.CAMPAIGNS.getByName(event.payload.campaignId);
    const budget = this.env.BUDGETS.getByName("account");
    const workflowId = event.instanceId;
    const retry = { retries: { limit: 3, delay: "1 second" as const, backoff: "exponential" as const } };
    try {
      if (event.payload.bootstrap) await step.do("bootstrap-fixture", retry, async () => {
        const spec = event.payload.bootstrap!;
        await coordinator.create(JSON.stringify(await createAtlasFixtureCampaign({ id: event.payload.campaignId, name: spec.name, maxTrials: spec.maxTrials, createdAt: new Date().toISOString(), source: { repository: "gmackie/autoresearch", revision: BUILD_INFO.revision }, evaluatorDigest: BUILD_INFO.evaluatorDigest, environmentDigest: BUILD_INFO.environmentDigest })));
        await coordinator.command("start", spec.enqueue === true);
        await coordinator.flushOutbox();
      });
      if (event.payload.bootstrap?.enqueue) return { status: "queued", campaignId: event.payload.campaignId };
      const initial = JSON.parse(await step.do("read-frozen-campaign", retry, () => coordinator.read())) as CampaignSnapshot;
      for (let index = 0; index < initial.search.maxTrials; index++) {
        const state = JSON.parse(await step.do(`state-${index}`, retry, () => coordinator.read())) as CampaignSnapshot;
        if (state.status === "paused" || state.status === "cancelled" || state.status === "failed") return { status: state.status, campaignId: state.id };
        if (state.trials[index]?.resultDigest) continue;
        const prepared = JSON.parse(await step.do(`prepare-${index}`, retry, () => coordinator.prepareStep(index, new Date().toISOString(), workflowId))) as PreparedAtlasTrial;
        await step.do(`account-reservation-${index}`, retry, async () => { await budget.reserve({ id: prepared.attempt.id, attemptId: prepared.attempt.id, category: "compute", scope: "search", allowanceMicrousd: 0 }); return true; });
        const dispatched = JSON.parse(await step.do(`dispatch-${index}`, retry, () => coordinator.dispatchStep(prepared.attempt.id, new Date().toISOString(), workflowId))) as { snapshot: CampaignSnapshot; attempt: ExecutionAttempt; execute: boolean };
        if (!dispatched.execute) {
          // A resumed workflow must not re-run an attempt still owned by its predecessor.
          let completed = false;
          for (let poll = 0; poll < 10; poll++) {
            const observed = JSON.parse(await step.do(`await-owner-${index}-${poll}`, retry, () => coordinator.read())) as CampaignSnapshot;
            if (observed.trials[index]?.resultDigest) { completed = true; break; }
            if (observed.status !== "running") return { status: observed.status, campaignId: observed.id };
            await step.sleep(`await-owner-delay-${index}-${poll}`, "1 second");
          }
          if (completed) continue;
          throw new Error("Prior attempt outcome remained unresolved; another execution was not admitted");
        }
        // This executor accepts immutable policy data. It never loads candidate code into the grader.
        const result = await step.do(`evaluate-${index}`, { retries: { limit: 0, delay: "1 second" } }, () => evaluateAtlasFixtureCandidate(dispatched.snapshot, prepared.candidate, prepared.trial, dispatched.attempt));
        // Commit evidence before accepting a terminal result. Replay is safe if any later step fails.
        await step.do(`persist-evidence-${index}`, retry, async () => {
          await putSealedArtifact(this.env.EVIDENCE, prepared.trial);
          await putSealedArtifact(this.env.EVIDENCE, { format: "atlas-policy.v1", policy: prepared.candidate.parameters, digest: prepared.candidate.artifactDigest });
          await putSealedArtifact(this.env.EVIDENCE, result);
          return result.digest;
        });
        await step.do(`settle-account-${index}`, retry, async () => { await budget.settle(prepared.attempt.id, 0, result.digest); return true; });
        await step.do(`accept-${index}`, retry, () => coordinator.acceptResult(JSON.stringify(result), new Date().toISOString(), workflowId));
        await step.do(`project-${index}`, retry, () => coordinator.flushOutbox());
      }
      const final = JSON.parse(await step.do("finish", retry, () => coordinator.finishRun(workflowId))) as CampaignSnapshot;
      await step.do("final-projection", retry, () => coordinator.flushOutbox());
      return { status: final.status, campaignId: final.id, incumbentDigest: final.search.incumbentDigest, evidenceMode: final.evidenceMode, evaluations: final.search.evaluations };
    } catch (error) {
      const current = JSON.parse(await coordinator.read()) as CampaignSnapshot;
      if (current.status === "paused" || current.status === "cancelled" || !await coordinator.isRunCurrent(workflowId)) return { status: current.status, campaignId: current.id };
      await coordinator.noteFailure("A workflow step exhausted its retry policy. Durable attempts and evidence are retained for investigation.", workflowId);
      await coordinator.flushOutbox();
      throw error;
    }
  }
}

export async function consumeDispatch(batch: MessageBatch<DispatchMessage>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const body = message.body;
    if (body.version !== "autoresearch.dispatch.v1" || !/^c-[a-zA-Z0-9-]+$/.test(body.campaignId) || !body.workflowId.startsWith(`${body.campaignId}-run-`)) { message.ack(); continue; }
    try {
      try { await env.CAMPAIGN_WORKFLOW.create({ id: body.workflowId, params: { campaignId: body.campaignId } }); }
      catch (error) {
        // A duplicate delivery is acknowledged only after the exact instance is observed.
        const instance = await env.CAMPAIGN_WORKFLOW.get(body.workflowId);
        const status = await instance.status();
        if (!status) throw error;
      }
      message.ack();
    } catch { message.retry({ delaySeconds: 30 }); }
  }
}
