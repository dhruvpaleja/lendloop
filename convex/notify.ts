import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalQuery, type MutationCtx } from "./_generated/server";
import { firstName } from "./lib/auth";
import { LOAN_EVENTS, type LoanEvent } from "./lib/constants";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, sign } from "./lib/hmac";

const loanEventValidator = v.union(
  v.literal(LOAN_EVENTS[0]),
  v.literal(LOAN_EVENTS[1]),
  v.literal(LOAN_EVENTS[2]),
  v.literal(LOAN_EVENTS[3]),
  v.literal(LOAN_EVENTS[4]),
);

/** Backoff between delivery attempts to n8n: 10s, 30s, 90s, 270s. */
export const RETRY_DELAYS_MS = [10_000, 30_000, 90_000, 270_000];

/**
 * Queue an n8n notification for a loan status change. Runs after the mutation
 * commits, so a slow or failing n8n never blocks or rolls back the user's action.
 * Each (loan, event) pair happens at most once, so `${loanId}:${event}` is a
 * stable event id that n8n uses to drop duplicate deliveries.
 */
export async function scheduleLoanEvent(ctx: MutationCtx, loanId: Id<"loans">, event: LoanEvent) {
  await ctx.scheduler.runAfter(0, internal.notify.dispatch, {
    loanId,
    event,
    eventId: `${loanId}:${event}`,
    attempt: 1,
  });
}

/**
 * Data minimisation: the payload carries only what the message needs. No tool
 * description, no condition, no other party's contact details, no internal user ids.
 */
export const buildPayload = internalQuery({
  args: { loanId: v.id("loans"), event: loanEventValidator, eventId: v.string() },
  handler: async (ctx, { loanId, event, eventId }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    const tool = await ctx.db.get(loan.toolId);
    const owner = await ctx.db.get(loan.ownerId);
    const borrower = await ctx.db.get(loan.borrowerId);
    if (!tool || !owner || !borrower) return null;

    // Requests and cancellations go to the lender; decisions and returns go to the borrower.
    const toLender = event === "loan.requested" || event === "loan.cancelled";
    const recipient = toLender ? owner : borrower;
    const counterpart = toLender ? borrower : owner;

    return {
      eventId,
      event,
      loanId,
      toolName: tool.name,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { firstName: firstName(recipient.name), email: recipient.email ?? null },
      counterpartFirstName: firstName(counterpart.name),
      occurredAt: new Date(loan.updatedAt).toISOString(),
    };
  },
});

export const dispatch = internalAction({
  args: {
    loanId: v.id("loans"),
    event: loanEventValidator,
    eventId: v.string(),
    attempt: v.number(),
  },
  handler: async (ctx, args) => {
    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_TO_N8N_SECRET;
    if (!url || !secret) {
      console.log(`[notify] n8n not configured; skipped ${args.eventId}`);
      return { delivered: false, reason: "not_configured" };
    }

    const payload = await ctx.runQuery(internal.notify.buildPayload, {
      loanId: args.loanId,
      event: args.event,
      eventId: args.eventId,
    });
    if (!payload) return { delivered: false, reason: "loan_missing" };

    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = await sign(secret, timestamp, body);

    let failure: string;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
          "x-lendloop-event-id": args.eventId,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return { delivered: true };
      failure = `n8n responded ${res.status}`;
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
    }

    const delay = RETRY_DELAYS_MS[args.attempt - 1];
    if (delay !== undefined) {
      console.warn(`[notify] ${args.eventId} attempt ${args.attempt} failed: ${failure}; retrying`);
      await ctx.scheduler.runAfter(delay, internal.notify.dispatch, { ...args, attempt: args.attempt + 1 });
      return { delivered: false, reason: "retrying" };
    }

    console.error(`[notify] ${args.eventId} gave up after ${args.attempt} attempts: ${failure}`);
    await ctx.runMutation(internal.automation.record, {
      idempotencyKey: `notification_failed:${args.eventId}`,
      loanId: args.loanId,
      kind: "notification_failed",
      source: "convex",
      detail: `${args.event}: ${failure}`.slice(0, 300),
    });
    return { delivered: false, reason: "gave_up" };
  },
});
