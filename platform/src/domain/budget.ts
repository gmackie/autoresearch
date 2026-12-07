import { canonicalJson, immutable, invariant, nonnegativeInteger } from "./canonical.js";
import type { BudgetLedger, BudgetSummary, CostReservation } from "./types.js";

const sum = (values: readonly number[]): number => { const result = values.reduce((a, b) => a + b, 0); nonnegativeInteger(result, "ledger sum"); return result; };
export function createBudget(limitMicrousd: number, confirmationHoldbackMicrousd = 0): BudgetLedger {
  nonnegativeInteger(limitMicrousd, "limitMicrousd"); nonnegativeInteger(confirmationHoldbackMicrousd, "confirmationHoldbackMicrousd");
  invariant(confirmationHoldbackMicrousd <= limitMicrousd, "invalid_budget", "Confirmation holdback exceeds total budget");
  return immutable({ limitMicrousd, confirmationHoldbackMicrousd, reservations: [] });
}
export function budgetSummary(ledger: BudgetLedger): BudgetSummary {
  const spentMicrousd = sum(ledger.reservations.filter((r) => r.status === "settled").map((r) => r.actualMicrousd!));
  const reservedMicrousd = sum(ledger.reservations.filter((r) => r.status === "reserved").map((r) => r.allowanceMicrousd));
  const uncertainMicrousd = sum(ledger.reservations.filter((r) => r.status === "unknown").map((r) => r.allowanceMicrousd));
  const encumbered = sum([spentMicrousd, reservedMicrousd, uncertainMicrousd]);
  const confirmationUsed = sum(ledger.reservations.filter((r) => r.scope === "confirmation").map((r) => r.status === "settled" ? r.actualMicrousd! : r.status === "released" ? 0 : r.allowanceMicrousd));
  const availableMicrousd = Math.max(0, ledger.limitMicrousd - encumbered);
  return immutable({ limitMicrousd: ledger.limitMicrousd, spentMicrousd, reservedMicrousd, uncertainMicrousd, availableMicrousd, searchAvailableMicrousd: Math.max(0, availableMicrousd - Math.max(0, ledger.confirmationHoldbackMicrousd - confirmationUsed)), overdrawn: encumbered > ledger.limitMicrousd });
}
export type ReservationInput = Pick<CostReservation, "id" | "attemptId" | "category" | "scope" | "allowanceMicrousd">;
export function reserveBudget(ledger: BudgetLedger, input: ReservationInput): BudgetLedger {
  nonnegativeInteger(input.allowanceMicrousd, "allowanceMicrousd");
  invariant(input.id.length > 0 && input.attemptId.length > 0, "invalid_reservation", "Reservation and attempt identities are required");
  const existing = ledger.reservations.find((r) => r.id === input.id);
  if (existing) {
    const { status: _s, actualMicrousd: _a, reconciliationRef: _r, ...original } = existing;
    invariant(canonicalJson(original) === canonicalJson(input), "idempotency_conflict", "Reservation key already identifies a different charge");
    return ledger;
  }
  const summary = budgetSummary(ledger);
  invariant(!summary.overdrawn, "budget_exhausted", "A reconciled overage blocks admission");
  const available = input.scope === "confirmation" ? summary.availableMicrousd : summary.searchAvailableMicrousd;
  invariant(input.allowanceMicrousd <= available, "budget_exhausted", "Insufficient unencumbered budget");
  return immutable({ ...ledger, reservations: [...ledger.reservations, { ...input, status: "reserved", actualMicrousd: null, reconciliationRef: null }] });
}
function update(ledger: BudgetLedger, id: string, f: (r: CostReservation) => CostReservation): BudgetLedger {
  invariant(ledger.reservations.some((r) => r.id === id), "missing_reservation", "No allowance exists for this charge");
  return immutable({ ...ledger, reservations: ledger.reservations.map((r) => r.id === id ? f(r) : r) });
}
/** Unknown provider outcomes keep the full allowance unavailable until reconciliation. */
export function markCostUnknown(ledger: BudgetLedger, id: string, reference: string): BudgetLedger {
  invariant(reference.length > 0, "missing_reference", "Unknown costs require a reconciliation reference");
  return update(ledger, id, (r) => {
    if (r.status === "unknown") { invariant(r.reconciliationRef === reference, "idempotency_conflict", "Unknown-cost reference changed"); return r; }
    invariant(r.status === "reserved", "terminal_cost", "A settled or released charge cannot become unknown");
    return { ...r, status: "unknown", reconciliationRef: reference };
  });
}
/** Record actual overages even when they exceed the allowance; future admissions stop. */
export function settleBudget(ledger: BudgetLedger, id: string, actualMicrousd: number, reference: string): BudgetLedger {
  nonnegativeInteger(actualMicrousd, "actualMicrousd"); invariant(reference.length > 0, "missing_reference", "Settlement requires an auditable reference");
  return update(ledger, id, (r) => {
    if (r.status === "settled") { invariant(r.actualMicrousd === actualMicrousd && r.reconciliationRef === reference, "idempotency_conflict", "Conflicting settlement for an immutable charge"); return r; }
    invariant(r.status !== "released", "terminal_cost", "A released reservation cannot be settled");
    return { ...r, status: "settled", actualMicrousd, reconciliationRef: reference };
  });
}
/** Only before dispatch, with independent proof that no billable execution began. */
export function releaseUndispatchedBudget(ledger: BudgetLedger, id: string, proof: { readonly neverDispatched: true; readonly reference: string }): BudgetLedger {
  invariant(proof.neverDispatched === true && proof.reference.length > 0, "missing_reference", "Non-dispatch proof is required");
  return update(ledger, id, (r) => {
    if (r.status === "released") { invariant(r.reconciliationRef === proof.reference, "idempotency_conflict", "Release proof changed"); return r; }
    invariant(r.status === "reserved", "terminal_cost", "Unknown or settled costs cannot be released by cancellation");
    return { ...r, status: "released", actualMicrousd: 0, reconciliationRef: proof.reference };
  });
}
export function withBudgetSummary(ledger: BudgetLedger): BudgetLedger & BudgetSummary { return immutable({ ...ledger, ...budgetSummary(ledger) }); }
