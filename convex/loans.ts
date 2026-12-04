import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { loanActivity } from "./automation";
import { firstName, forbidden, invalid, notFound, requireAdmin, requireUser } from "./lib/auth";
import { LIMITS } from "./lib/constants";
import { addDays, daysBetween, isIsoDate, rangesOverlap, todayUtc } from "./lib/dates";
import { scheduleLoanEvent } from "./notify";

/** Shape returned to the UI. Each viewer sees the other party's first name only. */
async function present(ctx: QueryCtx, loan: Doc<"loans">, viewer: "borrower" | "owner" | "admin") {
  const tool = await ctx.db.get(loan.toolId);
  const owner = await ctx.db.get(loan.ownerId);
  const borrower = await ctx.db.get(loan.borrowerId);
  const today = todayUtc();
  return {
    _id: loan._id,
    toolId: loan.toolId,
    toolName: tool?.name ?? "Removed tool",
    toolRemoved: tool?.removedAt !== undefined,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.endDate < today,
    createdAt: loan.createdAt,
    lenderName: viewer === "admin" ? (owner?.name ?? "Unknown") : firstName(owner?.name ?? "Neighbour"),
    lenderTrusted: owner?.trustedLender ?? false,
    borrowerName: viewer === "admin" ? (borrower?.name ?? "Unknown") : firstName(borrower?.name ?? "Neighbour"),
    activity: await loanActivity(ctx, loan._id),
  };
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt !== undefined) notFound("Tool not found.");
    if (tool.ownerId === me._id) invalid("You can't borrow your own tool.");

    if (!isIsoDate(startDate) || !isIsoDate(endDate)) invalid("Dates must be YYYY-MM-DD.");
    const today = todayUtc();
    if (startDate < today) invalid("The start date can't be in the past.");
    if (endDate < startDate) invalid("The end date must be on or after the start date.");
    if (startDate > addDays(today, LIMITS.maxDaysAhead)) {
      invalid(`You can book up to ${LIMITS.maxDaysAhead} days ahead.`);
    }
    if (daysBetween(startDate, endDate) + 1 > LIMITS.maxLoanDays) {
      invalid(`A loan can last at most ${LIMITS.maxLoanDays} days.`);
    }

    const approved = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
      .collect();
    if (approved.some((l) => rangesOverlap(l.startDate, l.endDate, startDate, endDate))) {
      invalid("The tool is already lent out for some of those dates.");
    }
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "requested"))
      .collect();
    if (pending.some((l) => l.borrowerId === me._id)) {
      invalid("You already have a pending request for this tool.");
    }

    const now = Date.now();
    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "requested",
      createdAt: now,
      updatedAt: now,
      reminderCount: 0,
    });
    await scheduleLoanEvent(ctx, loanId, "loan.requested");
    return loanId;
  },
});

/** Lender approves or declines a request on their own tool. */
export const decide = mutation({
  args: { loanId: v.id("loans"), approve: v.boolean() },
  handler: async (ctx, { loanId, approve }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) notFound("Request not found.");
    if (loan.ownerId !== me._id) forbidden("Only the lender can decide on this request.");
    if (loan.status !== "requested") invalid(`This request is already ${loan.status}.`);

    const tool = await ctx.db.get(loan.toolId);
    if (approve && (!tool || tool.removedAt !== undefined)) invalid("This listing was removed.");

    if (approve) {
      const approved = await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "approved"))
        .collect();
      if (approved.some((l) => rangesOverlap(l.startDate, l.endDate, loan.startDate, loan.endDate))) {
        invalid("You've already approved another loan for these dates.");
      }
    }

    const now = Date.now();
    await ctx.db.patch(loanId, {
      status: approve ? "approved" : "declined",
      decidedAt: now,
      updatedAt: now,
    });
    await scheduleLoanEvent(ctx, loanId, approve ? "loan.approved" : "loan.declined");
  },
});

/** Lender confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) notFound("Loan not found.");
    if (loan.ownerId !== me._id) forbidden("Only the lender can mark this loan returned.");
    if (loan.status !== "approved") invalid("Only an approved loan can be marked returned.");
    const now = Date.now();
    await ctx.db.patch(loanId, { status: "returned", returnedAt: now, updatedAt: now });
    await scheduleLoanEvent(ctx, loanId, "loan.returned");
  },
});

/** Borrower withdraws a request that hasn't been decided yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) notFound("Request not found.");
    if (loan.borrowerId !== me._id) forbidden("You can only cancel your own requests.");
    if (loan.status !== "requested") invalid("Only a pending request can be cancelled.");
    await ctx.db.patch(loanId, { status: "cancelled", updatedAt: Date.now() });
    await scheduleLoanEvent(ctx, loanId, "loan.cancelled");
  },
});

/** "My requests": loans I asked for. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(loans.map((l) => present(ctx, l, "borrower")));
  },
});

/** "Incoming requests": loans on tools I own. */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(loans.map((l) => present(ctx, l, "owner")));
  },
});

/** Admin: every loan. */
export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(300);
    return await Promise.all(loans.map((l) => present(ctx, l, "admin")));
  },
});
