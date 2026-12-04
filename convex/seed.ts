import { internalMutation } from "./_generated/server";
import { addDays, todayUtc } from "./lib/dates";
import { scheduleLoanEvent } from "./notify";

/**
 * Demo data for trying the automations without two Clerk accounts.
 * Internal, so only the CLI/dashboard can run it:
 *   npx convex run seed:demo
 * Creates two demo neighbours, three tools, an overdue approved loan (for the
 * daily reminder) and a fresh request (which fires the request notification).
 */
export const demo = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const today = todayUtc(now);
    const mk = (name: string, email: string) =>
      ctx.db.insert("users", {
        tokenIdentifier: `demo|${email}`,
        name,
        email,
        role: "user",
        trustedLender: false,
        createdAt: now,
      });
    const priya = await mk("Priya Demo", "priya@example.com");
    const sam = await mk("Sam Demo", "sam@example.com");
    await ctx.db.patch(priya, { trustedLender: true });

    const tool = (ownerId: typeof priya, name: string, category: "Power tools" | "Ladders" | "Garden") =>
      ctx.db.insert("tools", {
        ownerId,
        name,
        category,
        condition: "good",
        description: "Demo listing.",
        createdAt: now,
        updatedAt: now,
      });
    const drill = await tool(priya, "Cordless drill", "Power tools");
    const ladder = await tool(priya, "Step ladder (6 ft)", "Ladders");
    await tool(sam, "Hedge trimmer", "Garden");

    const overdue = await ctx.db.insert("loans", {
      toolId: drill,
      ownerId: priya,
      borrowerId: sam,
      startDate: addDays(today, -5),
      endDate: addDays(today, -2),
      status: "approved",
      createdAt: now,
      updatedAt: now,
      decidedAt: now,
      reminderCount: 0,
    });
    const requested = await ctx.db.insert("loans", {
      toolId: ladder,
      ownerId: priya,
      borrowerId: sam,
      startDate: addDays(today, 1),
      endDate: addDays(today, 3),
      status: "requested",
      createdAt: now,
      updatedAt: now,
      reminderCount: 0,
    });
    await scheduleLoanEvent(ctx, requested, "loan.requested");
    return { overdueLoanId: overdue, requestedLoanId: requested };
  },
});
