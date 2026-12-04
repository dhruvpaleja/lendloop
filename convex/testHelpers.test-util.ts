import { convexTest } from "convex-test";
import { internal, api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

export const NOW = Date.parse("2026-12-04T10:00:00Z");
export const TODAY = "2026-12-04";

/** A fresh in-memory backend with three signed-up users: two neighbours and an admin. */
export async function setup() {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: "alice", issuer: "test", name: "Alice Lender", email: "alice@example.com" });
  const bob = t.withIdentity({ subject: "bob", issuer: "test", name: "Bob Borrower", email: "bob@example.com" });
  const admin = t.withIdentity({ subject: "ada", issuer: "test", name: "Ada Admin", email: "ada@example.com" });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  await admin.mutation(api.users.store, {});
  await t.mutation(internal.users.setRoleByEmail, { email: "ada@example.com", role: "admin" });
  return { t, alice, bob, admin };
}

export async function listDrill(user: Awaited<ReturnType<typeof setup>>["alice"]) {
  return await user.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "Power tools",
    condition: "good",
    description: "Two batteries, keep them charged please.",
  });
}
