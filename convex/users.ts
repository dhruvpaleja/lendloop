import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser, requireAdmin } from "./lib/auth";

/**
 * Called by the client right after Clerk signs someone in. Creates the user row
 * or refreshes name/email from the verified Clerk token. Role and trusted flag
 * are never taken from the client.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new ConvexError({ code: "UNAUTHENTICATED", message: "Please sign in first." });
    }
    const name =
      identity.name ?? identity.givenName ?? identity.nickname ?? identity.email?.split("@")[0] ?? "Neighbour";
    const email = identity.email ?? undefined;

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (existing.name !== name || existing.email !== email) {
        await ctx.db.patch(existing._id, { name, email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      trustedLender: false,
      createdAt: Date.now(),
    });
  },
});

/** The signed-in user's own profile (no other users' data). */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return {
      _id: user._id,
      name: user.name,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

/** Admin: list members so an admin can mark Trusted Lenders. */
export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(500);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email,
      role: u.role,
      trustedLender: u.trustedLender,
      createdAt: u.createdAt,
    }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get(userId);
    if (!target) throw new ConvexError({ code: "NOT_FOUND", message: "User not found." });
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});

/**
 * Bootstrap the first admin from the CLI or dashboard. Internal functions are
 * not reachable from the browser:
 *   npx convex run users:setRoleByEmail '{"email":"you@example.com","role":"admin"}'
 */
export const setRoleByEmail = internalMutation({
  args: { email: v.string(), role: v.union(v.literal("admin"), v.literal("user")) },
  handler: async (ctx, { email, role }) => {
    const users = await ctx.db.query("users").collect();
    const target = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (!target) throw new Error(`No user with email ${email}. Sign in once first.`);
    await ctx.db.patch(target._id, { role });
    return target._id;
  },
});
