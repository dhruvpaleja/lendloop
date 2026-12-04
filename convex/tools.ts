import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { firstName, forbidden, invalid, notFound, requireUser } from "./lib/auth";
import { LIMITS } from "./lib/constants";
import { todayUtc } from "./lib/dates";
import { scheduleLoanEvent } from "./notify";
import { categoryValidator, conditionValidator } from "./lib/validators";

const PAGE = 200;

async function activeTools(ctx: QueryCtx, category: Doc<"tools">["category"] | undefined) {
  return await ctx.db
    .query("tools")
    .withIndex("by_removed_category", (q) =>
      category ? q.eq("removedAt", undefined).eq("category", category) : q.eq("removedAt", undefined),
    )
    .order("desc")
    .take(PAGE);
}

async function currentLoan(ctx: QueryCtx, toolId: Id<"tools">) {
  const today = todayUtc();
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.find((l) => l.startDate <= today) ?? null;
}

/** Public page: name and category only. No owner, no description, no auth needed. */
export const listPublic = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const tools = await activeTools(ctx, category);
    return tools.map((t) => ({ _id: t._id, name: t.name, category: t.category }));
  },
});

/** Signed-in board: full listing details plus the lender's first name. */
export const list = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const me = await requireUser(ctx);
    const tools = await activeTools(ctx, category);
    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        const loan = await currentLoan(ctx, t._id);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          ownerFirstName: owner ? firstName(owner.name) : "Neighbour",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: t.ownerId === me._id,
          onLoanUntil: loan?.endDate ?? null,
        };
      }),
    );
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(
      tools
        .filter((t) => t.removedAt === undefined)
        .map(async (t) => {
          const pending = await ctx.db
            .query("loans")
            .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "requested"))
            .collect();
          const loan = await currentLoan(ctx, t._id);
          return {
            _id: t._id,
            name: t.name,
            category: t.category,
            condition: t.condition,
            description: t.description,
            pendingRequests: pending.length,
            onLoanUntil: loan?.endDate ?? null,
          };
        }),
    );
  },
});

function cleanToolInput(input: { name: string; description: string }) {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 2) invalid("Give the tool a name.");
  if (name.length > LIMITS.toolName) invalid(`Name must be ${LIMITS.toolName} characters or fewer.`);
  if (description.length > LIMITS.description) {
    invalid(`Description must be ${LIMITS.description} characters or fewer.`);
  }
  return { name, description };
}

export const create = mutation({
  args: {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const { name, description } = cleanToolInput(args);
    const now = Date.now();
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool || tool.removedAt !== undefined) notFound("Tool not found.");
    if (tool.ownerId !== me._id) forbidden("You can only edit your own listings.");
    const { name, description } = cleanToolInput(args);
    await ctx.db.patch(tool._id, {
      name,
      category: args.category,
      condition: args.condition,
      description,
      updatedAt: Date.now(),
    });
  },
});

async function declineOpenRequests(ctx: MutationCtx, toolId: Id<"tools">) {
  const open = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "requested"))
    .collect();
  const now = Date.now();
  for (const loan of open) {
    await ctx.db.patch(loan._id, { status: "declined", decidedAt: now, updatedAt: now });
    await scheduleLoanEvent(ctx, loan._id, "loan.declined");
  }
}

/**
 * Owners can remove their own listing once nothing is out on loan.
 * Admins can remove any listing. Open requests are declined either way.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt !== undefined) notFound("Tool not found.");
    const isOwner = tool.ownerId === me._id;
    const isAdmin = me.role === "admin";
    if (!isOwner && !isAdmin) forbidden("You can only remove your own listings.");

    if (!isAdmin) {
      const out = await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
        .first();
      if (out) invalid("This tool has an approved loan. Mark it returned before removing it.");
    }

    await declineOpenRequests(ctx, toolId);
    await ctx.db.patch(toolId, { removedAt: Date.now(), removedBy: me._id });
  },
});

/** Admin view: every active listing with its owner. */
export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    if (me.role !== "admin") forbidden("Admins only.");
    const tools = await activeTools(ctx, undefined);
    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          ownerName: owner?.name ?? "Unknown",
          createdAt: t.createdAt,
        };
      }),
    );
  },
});
