// HMAC-SHA256 signing shared by both directions of the Convex <-> n8n link.
//
//   X-LendLoop-Timestamp: <unix seconds>
//   X-LendLoop-Signature: sha256=<hex(HMAC_SHA256(secret, `${timestamp}.${rawBody}`))>
//
// The timestamp is part of the signed string, so an old request cannot be
// replayed with a fresh timestamp. Requests older than the tolerance are refused.

export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const DEFAULT_TOLERANCE_SECONDS = 300;

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sign(secret: string, timestamp: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${rawBody}`));
  return `sha256=${toHex(mac)}`;
}

/** Compares two strings in time that depends only on their length. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verify(opts: {
  secret: string | undefined;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): Promise<VerifyResult> {
  const { secret, timestamp, signature, rawBody } = opts;
  if (!secret) return { ok: false, reason: "secret not configured" };
  if (!timestamp || !signature) return { ok: false, reason: "missing signature headers" };
  if (!/^\d{9,12}$/.test(timestamp)) return { ok: false, reason: "bad timestamp" };
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = opts.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (Math.abs(now - Number(timestamp)) > tolerance) {
    return { ok: false, reason: "timestamp outside tolerance" };
  }
  const expected = await sign(secret, timestamp, rawBody);
  if (!timingSafeEqual(expected, signature.trim().toLowerCase())) {
    return { ok: false, reason: "signature mismatch" };
  }
  return { ok: true };
}
