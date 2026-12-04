import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { firstName, requireAdmin } from "./lib/auth";
import { daysBetween, todayUtc } from "./lib/dates";
import { automationKindValidator, type AutomationKind } from "./lib/validators";

/** A loan is reminded at most once per this window, even if n8n runs twice. */
export const REMINDER_COOLDOWN_MS = 20 * 60 * 60 * 1000;

export type RecordInput = {
  idempotencyKey: string;
  loanId?: Id<"loans">;
  kind: AutomationKind;
  source: "convex" | "n8n";
  at?: number;
  detail?: string;
};

/**
 * Idempotent write. Convex mutations are serialisable transactions, so the
 * read-then-insert on `by_key` cannot race: a second write with the same key
 * sees the first and returns `duplicate: true` without side effects.
 */
export async function recordEvent(
  ctx: MutationCtx,
  input: RecordInput,
): Promise<{ duplicate: boolean; id: Id<"automationEvents"> }> {
  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_key", (q) => q.eq("idempotencyKey", input.idempotencyKey))
    .unique();
  if (existing) return { duplicate: true, id: existing._id };

  const at = input.at ?? Date.now();
  const id = await ctx.db.insert("automationEvents", {
    idempotencyKey: input.idempotencyKey,
    loanId: input.loanId,
    kind: input.kind,
    source: input.source,
    at,
    detail: input.detail,
  });

  if (input.kind === "reminder_sent" && input.loanId) {
    const loan = await ctx.db.get(input.loanId);
    if (loan) {
      await ctx.db.patch(loan._id, {
        lastReminderAt: Math.max(loan.lastReminderAt ?? 0, at),
        reminderCount: loan.reminderCount + 1,
      });
    }
  }
  return { duplicate: false, id };
}

export const record = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.optional(v.id("loans")),
    kind: automationKindValidator,
    source: v.union(v.literal("convex"), v.literal("n8n")),
    at: v.optional(v.number()),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => await recordEvent(ctx, args),
});

/**
 * Approved loans whose end date has passed and that were not reminded within
 * the cooldown. Returns only what a reminder message needs.
 */
export const overdueLoans = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const today = todayUtc(now);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(200);
    const due = loans.filter((l) => !l.lastReminderAt || now - l.lastReminderAt >= REMINDER_COOLDOWN_MS);
    const rows = await Promise.all(
      due.map(async (loan) => {
        const tool = await ctx.db.get(loan.toolId);
        const borrower = await ctx.db.get(loan.borrowerId);
        if (!tool || !borrower) return null;
        return {
          loanId: loan._id,
          toolName: tool.name,
          endDate: loan.endDate,
          daysOverdue: daysBetween(loan.endDate, today),
          borrower: { firstName: firstName(borrower.name), email: borrower.email ?? null },
          reminderKey: `reminder:${loan._id}:${today}`,
        };
      }),
    );
    return rows.filter((r) => r !== null);
  },
});

/** Activity lines shown on a loan card, newest first. */
export async function loanActivity(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(5);
  return events.map((e) => ({ kind: e.kind, at: e.at }));
}

/** Admin: recent failures so broken automations are visible in the app. */
export const recentFailures = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const kinds: AutomationKind[] = ["workflow_error", "notification_failed", "reminder_failed"];
    const lists = await Promise.all(
      kinds.map((kind) =>
        ctx.db
          .query("automationEvents")
          .withIndex("by_kind", (q) => q.eq("kind", kind))
          .order("desc")
          .take(20),
      ),
    );
    return lists
      .flat()
      .sort((a, b) => b.at - a.at)
      .slice(0, 30)
      .map((e: Doc<"automationEvents">) => ({
        _id: e._id,
        kind: e.kind,
        at: e.at,
        detail: e.detail ?? null,
        loanId: e.loanId ?? null,
      }));
  },
});
