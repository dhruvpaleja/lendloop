import { httpRouter } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { httpAction, internalMutation } from "./_generated/server";
import { recordEvent } from "./automation";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/hmac";

const MAX_BODY_BYTES = 16 * 1024;
const N8N_WRITABLE_KINDS = ["notification_sent", "reminder_sent", "reminder_failed", "workflow_error"] as const;
type N8nKind = (typeof N8N_WRITABLE_KINDS)[number];

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** Reads the raw body and checks the n8n -> Convex HMAC signature. */
async function readSigned(req: Request): Promise<{ ok: true; raw: string } | { ok: false; res: Response }> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return { ok: false, res: json(413, { error: "payload too large" }) };
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return { ok: false, res: json(413, { error: "payload too large" }) };

  const result = await verify({
    secret: process.env.N8N_TO_LENDLOOP_SECRET,
    timestamp: req.headers.get(TIMESTAMP_HEADER),
    signature: req.headers.get(SIGNATURE_HEADER),
    rawBody: raw,
  });
  if (!result.ok) {
    // Log the reason for operators; tell the caller nothing useful.
    console.warn(`[http] rejected ${new URL(req.url).pathname}: ${result.reason}`);
    return { ok: false, res: json(401, { error: "unauthorized" }) };
  }
  return { ok: true, raw };
}

type EventBody = {
  idempotencyKey: string;
  kind: N8nKind;
  loanId?: string;
  detail?: string;
  occurredAt?: string;
};

function parseEventBody(raw: string): EventBody | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.idempotencyKey !== "string" || d.idempotencyKey.length < 3 || d.idempotencyKey.length > 200) {
    return null;
  }
  if (typeof d.kind !== "string" || !(N8N_WRITABLE_KINDS as readonly string[]).includes(d.kind)) return null;
  if (d.loanId !== undefined && typeof d.loanId !== "string") return null;
  if (d.detail !== undefined && typeof d.detail !== "string") return null;
  if (d.occurredAt !== undefined && (typeof d.occurredAt !== "string" || Number.isNaN(Date.parse(d.occurredAt)))) {
    return null;
  }
  return {
    idempotencyKey: d.idempotencyKey,
    kind: d.kind as N8nKind,
    loanId: d.loanId as string | undefined,
    detail: (d.detail as string | undefined)?.slice(0, 300),
    occurredAt: d.occurredAt as string | undefined,
  };
}

/** Validates the loan id and records the event exactly once. */
export const recordFromN8n = internalMutation({
  args: {
    idempotencyKey: v.string(),
    kind: v.union(
      v.literal("notification_sent"),
      v.literal("reminder_sent"),
      v.literal("reminder_failed"),
      v.literal("workflow_error"),
    ),
    loanId: v.optional(v.string()),
    detail: v.optional(v.string()),
    at: v.number(),
  },
  handler: async (ctx, args) => {
    let loanId = undefined;
    if (args.loanId) {
      loanId = ctx.db.normalizeId("loans", args.loanId) ?? undefined;
      if (!loanId || !(await ctx.db.get(loanId))) return { status: "unknown_loan" as const };
    } else if (args.kind !== "workflow_error") {
      return { status: "missing_loan" as const };
    }
    const { duplicate } = await recordEvent(ctx, {
      idempotencyKey: args.idempotencyKey,
      kind: args.kind,
      loanId,
      source: "n8n",
      at: args.at,
      detail: args.detail,
    });
    return { status: duplicate ? ("duplicate" as const) : ("recorded" as const) };
  },
});

const http = httpRouter();

/** Daily reminder workflow: which approved loans are overdue and not yet reminded today. */
http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const signed = await readSigned(req);
    if (!signed.ok) return signed.res;
    const now = Date.now();
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { now });
    return json(200, { asOf: new Date(now).toISOString(), loans });
  }),
});

/** Write-back from both workflows and the error workflow. Idempotent by `idempotencyKey`. */
http.route({
  path: "/n8n/events",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const signed = await readSigned(req);
    if (!signed.ok) return signed.res;
    const body = parseEventBody(signed.raw);
    if (!body) return json(400, { error: "invalid body" });

    const now = Date.now();
    const at = body.occurredAt ? Math.min(Date.parse(body.occurredAt), now) : now;
    const result = await ctx.runMutation(internal.http.recordFromN8n, {
      idempotencyKey: body.idempotencyKey,
      kind: body.kind,
      loanId: body.loanId,
      detail: body.detail,
      at,
    });
    if (result.status === "unknown_loan" || result.status === "missing_loan") {
      // Not something a retry fixes: the n8n node fails and the error workflow reports it.
      return json(422, { error: result.status });
    }
    return json(200, { ok: true, duplicate: result.status === "duplicate" });
  }),
});

export default http;
