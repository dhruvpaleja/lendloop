import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sign, verify } from "./lib/hmac";
import { NOW, listDrill, setup } from "./testHelpers.test-util";

const INBOUND = "test-inbound-secret";
const OUTBOUND = "test-outbound-secret";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("N8N_TO_LENDLOOP_SECRET", INBOUND);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function signedPost(
  t: Awaited<ReturnType<typeof setup>>["t"],
  path: string,
  body: unknown,
  opts: { secret?: string; timestamp?: number } = {},
) {
  const raw = JSON.stringify(body);
  const ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const signature = await sign(opts.secret ?? INBOUND, ts, raw);
  return await t.fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lendloop-timestamp": ts, "x-lendloop-signature": signature },
    body: raw,
  });
}

/** An approved loan that ended two days ago. */
async function overdueLoan() {
  const ctx = await setup();
  const toolId = await listDrill(ctx.alice);
  const loanId = await ctx.bob.mutation(api.loans.request, { toolId, startDate: "2026-12-04", endDate: "2026-12-05" });
  await ctx.alice.mutation(api.loans.decide, { loanId, approve: true });
  vi.setSystemTime(Date.parse("2026-12-07T09:00:00Z"));
  return { ...ctx, loanId };
}

describe("HMAC helper", () => {
  test("round-trips and rejects tampering, wrong secrets and stale timestamps", async () => {
    const ts = "1764842400";
    const sig = await sign("s3cret", ts, '{"a":1}');
    const now = Number(ts);
    expect(
      await verify({ secret: "s3cret", timestamp: ts, signature: sig, rawBody: '{"a":1}', nowSeconds: now }),
    ).toEqual({
      ok: true,
    });
    expect(
      (await verify({ secret: "s3cret", timestamp: ts, signature: sig, rawBody: '{"a":2}', nowSeconds: now })).ok,
    ).toBe(false);
    expect(
      (await verify({ secret: "other", timestamp: ts, signature: sig, rawBody: '{"a":1}', nowSeconds: now })).ok,
    ).toBe(false);
    expect(
      (await verify({ secret: "s3cret", timestamp: ts, signature: sig, rawBody: '{"a":1}', nowSeconds: now + 301 })).ok,
    ).toBe(false);
    expect((await verify({ secret: undefined, timestamp: ts, signature: sig, rawBody: "", nowSeconds: now })).ok).toBe(
      false,
    );
  });
});

describe("n8n -> Convex endpoints", () => {
  test("unsigned, mis-signed and replayed requests are refused and write nothing", async () => {
    const { t, loanId } = await overdueLoan();
    const body = { idempotencyKey: `reminder:${loanId}:2026-12-07`, kind: "reminder_sent", loanId };

    const unsigned = await t.fetch("/n8n/events", { method: "POST", body: JSON.stringify(body) });
    expect(unsigned.status).toBe(401);
    expect((await signedPost(t, "/n8n/events", body, { secret: "wrong" })).status).toBe(401);
    const stale = Math.floor(Date.now() / 1000) - 600;
    expect((await signedPost(t, "/n8n/events", body, { timestamp: stale })).status).toBe(401);
    expect((await signedPost(t, "/n8n/overdue-loans", {}, { secret: "wrong" })).status).toBe(401);

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toHaveLength(0);
  });

  test("overdue endpoint returns only what a reminder needs", async () => {
    const { t, loanId } = await overdueLoan();
    const res = await signedPost(t, "/n8n/overdue-loans", {});
    expect(res.status).toBe(200);
    const { loans } = await res.json();
    expect(loans).toEqual([
      {
        loanId,
        toolName: "Cordless drill",
        endDate: "2026-12-05",
        daysOverdue: 2,
        borrower: { firstName: "Bob", email: "bob@example.com" },
        reminderKey: `reminder:${loanId}:2026-12-07`,
      },
    ]);
  });

  test("reminder write-back is idempotent", async () => {
    const { t, bob, loanId } = await overdueLoan();
    const body = {
      idempotencyKey: `reminder:${loanId}:2026-12-07`,
      kind: "reminder_sent",
      loanId,
      occurredAt: "2026-12-07T09:00:00.000Z",
    };

    const first = await signedPost(t, "/n8n/events", body);
    expect(await first.json()).toEqual({ ok: true, duplicate: false });
    // n8n retried after a timeout, or the workflow ran twice: same key, no second effect.
    const second = await signedPost(t, "/n8n/events", body);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true, duplicate: true });

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toHaveLength(1);
    const loan = await t.run((ctx) => ctx.db.get(loanId as Id<"loans">));
    expect(loan?.reminderCount).toBe(1);

    // The borrower sees it on the loan card ("Reminder sent 2 days ago").
    vi.setSystemTime(Date.parse("2026-12-09T09:00:00Z"));
    const [mine] = await bob.query(api.loans.myRequests, {});
    expect(mine.activity).toEqual([{ kind: "reminder_sent", at: Date.parse("2026-12-07T09:00:00Z") }]);
  });

  test("a reminded loan is not offered again the same day", async () => {
    const { t, loanId } = await overdueLoan();
    await signedPost(t, "/n8n/events", {
      idempotencyKey: `reminder:${loanId}:2026-12-07`,
      kind: "reminder_sent",
      loanId,
    });
    const { loans } = await (await signedPost(t, "/n8n/overdue-loans", {})).json();
    expect(loans).toHaveLength(0);
  });

  test("bad bodies and unknown loans are rejected; error-workflow reports need no loan", async () => {
    const { t } = await setup();
    expect((await signedPost(t, "/n8n/events", { kind: "reminder_sent" })).status).toBe(400);
    expect((await signedPost(t, "/n8n/events", { idempotencyKey: "abc", kind: "notification_failed" })).status).toBe(
      400,
    );
    expect(
      (await signedPost(t, "/n8n/events", { idempotencyKey: "abc", kind: "reminder_sent", loanId: "nope" })).status,
    ).toBe(422);
    const err = await signedPost(t, "/n8n/events", {
      idempotencyKey: "workflow_error:exec-42",
      kind: "workflow_error",
      detail: "Daily overdue reminder failed at node 'Fetch overdue loans'",
    });
    expect(err.status).toBe(200);
  });
});

describe("Convex -> n8n notifications", () => {
  test("payload is signed and minimal", async () => {
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook/lendloop-loan-event");
    vi.stubEnv("LENDLOOP_TO_N8N_SECRET", OUTBOUND);
    const calls: { headers: Headers; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push({ headers: new Headers(init.headers), body: String(init.body) });
        return new Response("{}", { status: 202 });
      }),
    );

    const { t, alice, bob } = await setup();
    const toolId = await listDrill(alice);
    await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-06" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(1);
    const { headers, body } = calls[0];
    const check = await verify({
      secret: OUTBOUND,
      timestamp: headers.get("x-lendloop-timestamp"),
      signature: headers.get("x-lendloop-signature"),
      rawBody: body,
    });
    expect(check.ok).toBe(true);
    const payload = JSON.parse(body);
    expect(payload).toMatchObject({
      event: "loan.requested",
      toolName: "Cordless drill",
      recipient: { firstName: "Alice", email: "alice@example.com" },
      counterpartFirstName: "Bob",
    });
    // No description, no borrower email, no internal user ids.
    expect(body).not.toContain("batteries");
    expect(body).not.toContain("bob@example.com");
    expect(Object.keys(payload).sort()).toEqual(
      [
        "counterpartFirstName",
        "endDate",
        "event",
        "eventId",
        "loanId",
        "occurredAt",
        "recipient",
        "startDate",
        "toolName",
      ].sort(),
    );
  });

  test("failed deliveries are retried, then recorded once as a visible failure", async () => {
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook/lendloop-loan-event");
    vi.stubEnv("LENDLOOP_TO_N8N_SECRET", OUTBOUND);
    const fetchMock = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const { t, alice, bob, admin } = await setup();
    const toolId = await listDrill(alice);
    await bob.mutation(api.loans.request, { toolId, startDate: "2026-12-05", endDate: "2026-12-06" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    const failures = await admin.query(api.automation.recentFailures, {});
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ kind: "notification_failed" });
    expect(failures[0].detail).toContain("503");
  });
});
