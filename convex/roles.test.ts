import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { NOW, listDrill, setup } from "./testHelpers.test-util";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("public access", () => {
  test("visitors see only name and category", async () => {
    const { t, alice } = await setup();
    await listDrill(alice);
    const tools = await t.query(api.tools.listPublic, {});
    expect(tools).toHaveLength(1);
    expect(Object.keys(tools[0]).sort()).toEqual(["_id", "category", "name"]);
  });

  test("signed-out callers cannot read the full board or write", async () => {
    const { t } = await setup();
    await expect(t.query(api.tools.list, {})).rejects.toThrow(/sign in/i);
    await expect(
      t.mutation(api.tools.create, { name: "Saw", category: "Hand tools", condition: "good", description: "" }),
    ).rejects.toThrow(/sign in/i);
  });
});

describe("listings belong to their owner", () => {
  test("another user cannot edit or remove my tool", async () => {
    const { alice, bob } = await setup();
    const toolId = await listDrill(alice);
    await expect(
      bob.mutation(api.tools.update, {
        toolId,
        name: "Mine now",
        category: "Power tools",
        condition: "worn",
        description: "",
      }),
    ).rejects.toThrow(/your own listings/);
    await expect(bob.mutation(api.tools.remove, { toolId })).rejects.toThrow(/your own listings/);
  });

  test("an admin can remove any listing, and its open requests are declined", async () => {
    const { t, alice, bob, admin } = await setup();
    const toolId = await listDrill(alice);
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-06" });
    await admin.mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(0);
    const loan = await t.run((ctx) => ctx.db.get(loanId));
    expect(loan?.status).toBe("declined");
  });

  test("an owner cannot remove a tool that is out on loan", async () => {
    const { alice, bob } = await setup();
    const toolId = await listDrill(alice);
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-04", endDate: "2026-12-06" });
    await alice.mutation(api.loans.decide, { loanId, approve: true });
    await expect(alice.mutation(api.tools.remove, { toolId })).rejects.toThrow(/approved loan/);
  });
});

describe("loan requests", () => {
  test("only the lender can approve, decline or mark returned", async () => {
    const { alice, bob, admin } = await setup();
    const toolId = await listDrill(alice);
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-07" });

    await expect(bob.mutation(api.loans.decide, { loanId, approve: true })).rejects.toThrow(/Only the lender/);
    // Admins moderate listings; they don't decide other people's loans.
    await expect(admin.mutation(api.loans.decide, { loanId, approve: true })).rejects.toThrow(/Only the lender/);

    await alice.mutation(api.loans.decide, { loanId, approve: true });
    await expect(bob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/Only the lender/);
    await alice.mutation(api.loans.markReturned, { loanId });

    const mine = await bob.query(api.loans.myRequests, {});
    expect(mine[0].status).toBe("returned");
  });

  test("only the borrower can withdraw a request", async () => {
    const { alice, bob } = await setup();
    const toolId = await listDrill(alice);
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-05" });
    await expect(alice.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/your own requests/);
    await bob.mutation(api.loans.cancel, { loanId });
  });

  test("you cannot borrow your own tool", async () => {
    const { alice } = await setup();
    const toolId = await listDrill(alice);
    await expect(
      alice.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-06" }),
    ).rejects.toThrow(/own tool/);
  });

  test("dates are validated and approved loans cannot overlap", async () => {
    const { t, alice, bob } = await setup();
    const carol = t.withIdentity({ subject: "carol", issuer: "test", name: "Carol", email: "carol@example.com" });
    await carol.mutation(api.users.store, {});
    const toolId = await listDrill(alice);

    await expect(
      bob.mutation(api.loans.request, { toolId, startDate: "2026-12-01", endDate: "2026-12-02" }),
    ).rejects.toThrow(/past/);
    await expect(
      bob.mutation(api.loans.request, { toolId, startDate: "2026-12-08", endDate: "2026-12-06" }),
    ).rejects.toThrow(/on or after/);

    const first = await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-08" });
    await alice.mutation(api.loans.decide, { loanId: first, approve: true });
    await expect(
      carol.mutation(api.loans.request, { toolId, startDate: "2026-12-07", endDate: "2026-12-09" }),
    ).rejects.toThrow(/already lent out/);
  });

  test("users only see their own loans; the other party is a first name", async () => {
    const { t, alice, bob } = await setup();
    const carol = t.withIdentity({ subject: "carol", issuer: "test", name: "Carol Third", email: "carol@example.com" });
    await carol.mutation(api.users.store, {});
    const toolId = await listDrill(alice);
    await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-06" });

    expect(await carol.query(api.loans.myRequests, {})).toHaveLength(0);
    expect(await carol.query(api.loans.incoming, {})).toHaveLength(0);
    const incoming = await alice.query(api.loans.incoming, {});
    expect(incoming).toHaveLength(1);
    expect(incoming[0].borrowerName).toBe("Bob");
  });
});

describe("admin-only functions", () => {
  test("regular users are refused, admins are allowed", async () => {
    const { alice, admin } = await setup();
    const aliceId = (await alice.query(api.users.me, {}))!._id;

    await expect(alice.query(api.loans.all, {})).rejects.toThrow(/Admins only/);
    await expect(alice.query(api.users.listForAdmin, {})).rejects.toThrow(/Admins only/);
    await expect(alice.query(api.automation.recentFailures, {})).rejects.toThrow(/Admins only/);
    await expect(alice.query(api.tools.listForAdmin, {})).rejects.toThrow(/Admins only/);
    await expect(alice.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true })).rejects.toThrow(
      /Admins only/,
    );

    await admin.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true });
    expect((await alice.query(api.users.me, {}))!.trustedLender).toBe(true);
    expect(await admin.query(api.loans.all, {})).toEqual([]);
  });

  test("signing in again never changes role or trusted status", async () => {
    const { t, alice } = await setup();
    await t.run(async (ctx) => {
      const u = (await ctx.db.query("users").collect()).find((x) => x.email === "alice@example.com")!;
      await ctx.db.patch(u._id, { trustedLender: true });
    });
    await alice.mutation(api.users.store, {});
    const me = await alice.query(api.users.me, {});
    expect(me).toMatchObject({ role: "user", trustedLender: true });
  });
});
