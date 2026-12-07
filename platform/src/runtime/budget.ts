import { DurableObject } from "cloudflare:workers";
import { createBudget, reserveBudget, settleBudget, markCostUnknown, releaseUndispatchedBudget, withBudgetSummary } from "../domain/budget.js";
import type { ReservationInput } from "../domain/budget.js";
import type { BudgetLedger } from "../domain/types.js";
import type { Env } from "../env.js";
import { requireCondition } from "../errors.js";

/** One account ledger serializes reservations across every campaign. No external awaits in transactions. */
export class BudgetCoordinator extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS budget (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), value TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS blocked_reservations (id TEXT PRIMARY KEY, reason TEXT NOT NULL)");
    const initial = createBudget(Number(env.ACCOUNT_BUDGET_MICROUSD ?? "0"));
    ctx.storage.sql.exec("INSERT OR IGNORE INTO budget VALUES (1, ?)", JSON.stringify(initial));
  }
  private load(): BudgetLedger { return JSON.parse(this.ctx.storage.sql.exec<{ value: string }>("SELECT value FROM budget WHERE singleton = 1").one().value) as BudgetLedger; }
  private save(value: BudgetLedger) { this.ctx.storage.sql.exec("UPDATE budget SET value = ? WHERE singleton = 1", JSON.stringify(value)); return withBudgetSummary(value); }
  summary() { return withBudgetSummary(this.load()); }
  reserve(input: ReservationInput) {
    requireCondition(this.ctx.storage.sql.exec("SELECT id FROM blocked_reservations WHERE id=?", input.id).toArray().length === 0, "reservation_stopped", "Attempt was stopped before admission.", 409);
    return this.save(reserveBudget(this.load(), input));
  }
  settle(id: string, amount: number, reference: string) { return this.save(settleBudget(this.load(), id, amount, reference)); }
  unknown(id: string, reference: string) { return this.save(markCostUnknown(this.load(), id, reference)); }
  release(id: string, reference: string) { return this.save(releaseUndispatchedBudget(this.load(), id, { neverDispatched: true, reference })); }
  stop(id: string, neverDispatched: boolean, reference: string) {
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO blocked_reservations VALUES(?,?)", id, reference);
    const ledger = this.load();
    const reservation = ledger.reservations.find((r) => r.id === id);
    if (!reservation || reservation.status !== "reserved") return withBudgetSummary(ledger);
    return this.save(neverDispatched ? releaseUndispatchedBudget(ledger, id, { neverDispatched: true, reference }) : markCostUnknown(ledger, id, reference));
  }
}
