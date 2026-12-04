// Fails if an exported workflow contains anything that looks like a secret.
// Secrets must come from the environment ($env.*) or n8n credentials only.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "workflows");
const PATTERNS = [
  [/sk_(live|test)_[A-Za-z0-9]{10,}/, "Clerk/Stripe secret key"],
  [/pk_(live|test)_[A-Za-z0-9]{10,}/, "publishable key"],
  [/(secret|password|token|apikey|api_key)["']?\s*[:=]\s*["'][^"'$={][^"']{6,}["']/i, "hard-coded secret value"],
  [/https?:\/\/[^"'\s]*\.convex\.(cloud|site)/, "hard-coded Convex URL"],
  [/"credentials"\s*:\s*\{[^}]*"id"/, "credential reference with id"],
];

let failed = false;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const text = readFileSync(join(dir, file), "utf8");
  JSON.parse(text);
  for (const [re, label] of PATTERNS) {
    if (re.test(text)) {
      console.error(`${file}: looks like a ${label}`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
console.log("n8n workflows: no secrets found");
