// Generates the exported n8n workflow JSON in n8n/workflows/.
// The three workflows share signing code, so it lives here once instead of being
// hand-copied between Code nodes.  Run: node n8n/build-workflows.mjs
//
// No secret appears in the output: Code nodes read them from the environment
// ($env) at run time. `npm run n8n:check` fails if anything secret-looking slips in.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "workflows");

const IDS = {
  notify: "LLnotifyRequest1",
  overdue: "LLoverdueRemind1",
  errors: "LLerrorHandler01",
};

const CONVEX_URL = "={{ $env.LENDLOOP_CONVEX_SITE_URL }}";

// ---- shared code snippets -------------------------------------------------

const SIGN = `const crypto = require('crypto');
// n8n -> Convex: HMAC-SHA256 over "<timestamp>.<raw body>", secret from the environment.
function signBody(body) {
  const secret = $env.N8N_TO_LENDLOOP_SECRET;
  if (!secret) throw new Error('N8N_TO_LENDLOOP_SECRET is not set');
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex');
  return { raw, timestamp, signature };
}`;

const MASK = `// Logs never carry a full address.
function mask(email) {
  if (!email) return '(no email on file)';
  const [user, domain] = email.split('@');
  return user.slice(0, 1) + '***@' + domain;
}`;

// ---- node builders --------------------------------------------------------

let uuid = 0;
const id = (wf) => `${wf}-0000-4000-8000-${String(++uuid).padStart(12, "0")}`;

function code(wf, name, position, jsCode, extra = {}) {
  return {
    id: id(wf),
    name,
    type: "n8n-nodes-base.code",
    typeVersion: 2,
    position,
    parameters: { mode: extra.mode ?? "runOnceForAllItems", jsCode },
    ...(extra.onError ? { onError: extra.onError } : {}),
  };
}

/** POST a pre-signed raw body to Convex, retrying transient failures. */
function postToConvex(wf, name, position, path) {
  return {
    id: id(wf),
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: "POST",
      url: `${CONVEX_URL}${path}`,
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: "x-lendloop-timestamp", value: "={{ $json.timestamp }}" },
          { name: "x-lendloop-signature", value: "={{ $json.signature }}" },
        ],
      },
      sendBody: true,
      contentType: "raw",
      rawContentType: "application/json",
      body: "={{ $json.raw }}",
      options: { timeout: 10000 },
    },
  };
}

const link = (...names) => ({
  main: names.map((group) => (group ?? []).map((node) => ({ node, type: "main", index: 0 }))),
});

function workflow({ wfId, name, nodes, connections, description, isErrorHandler = false }) {
  return {
    id: wfId,
    name,
    active: false,
    isArchived: false,
    nodes,
    connections,
    pinData: {},
    settings: {
      executionOrder: "v1",
      // Data minimisation: successful runs keep no payloads. Failed runs are kept
      // (pruned by EXECUTIONS_DATA_MAX_AGE) so someone can debug them.
      saveDataSuccessExecution: "none",
      saveDataErrorExecution: "all",
      saveManualExecutions: false,
      saveExecutionProgress: false,
      ...(isErrorHandler ? {} : { errorWorkflow: IDS.errors }),
    },
    meta: { description },
    tags: [],
  };
}

// ---- 1. Request notification ---------------------------------------------

const notify = (() => {
  const wf = "1a000000";
  const nodes = [
    {
      id: id(wf),
      name: "Loan event webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [0, 0],
      webhookId: "6c1f0c39-2f5c-4a2f-9a51-1e5d0b7a1101",
      parameters: {
        httpMethod: "POST",
        path: "lendloop-loan-event",
        responseMode: "responseNode",
        options: { rawBody: true },
      },
    },
    code(
      wf,
      "Verify signature",
      [220, 0],
      `const crypto = require('crypto');
// Convex -> n8n: check HMAC-SHA256 over "<timestamp>.<raw body>" before trusting anything.
const item = $input.first();
const headers = item.json.headers || {};
let raw;
if (item.binary && item.binary.data) {
  raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8');
} else {
  raw = JSON.stringify(item.json.body);
}

const secret = $env.LENDLOOP_TO_N8N_SECRET;
const timestamp = headers['x-lendloop-timestamp'] || '';
const signature = String(headers['x-lendloop-signature'] || '');
let reason = '';
if (!secret) reason = 'LENDLOOP_TO_N8N_SECRET is not set';
else if (!/^\\d{9,12}$/.test(timestamp)) reason = 'bad timestamp';
else if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) reason = 'timestamp outside tolerance';
else {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) reason = 'signature mismatch';
}
if (reason) return [{ json: { valid: false, reason } }];

// Keep only the fields the message needs; everything else is dropped here.
const p = JSON.parse(raw);
return [{
  json: {
    valid: true,
    eventId: p.eventId,
    event: p.event,
    loanId: p.loanId,
    toolName: p.toolName,
    startDate: p.startDate,
    endDate: p.endDate,
    recipientFirstName: p.recipient && p.recipient.firstName,
    recipientEmail: p.recipient && p.recipient.email,
    counterpartFirstName: p.counterpartFirstName,
  },
}];`,
    ),
    {
      id: id(wf),
      name: "Signature valid?",
      type: "n8n-nodes-base.if",
      typeVersion: 2,
      position: [440, 0],
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "strict" },
          conditions: [
            {
              id: "b6a7a0e2-6d5f-4d61-9a3c-7d1f6f0e2a01",
              leftValue: "={{ $json.valid }}",
              rightValue: true,
              operator: { type: "boolean", operation: "true", singleValue: true },
            },
          ],
          combinator: "and",
        },
        options: {},
      },
    },
    {
      id: id(wf),
      name: "Reject (401)",
      type: "n8n-nodes-base.respondToWebhook",
      typeVersion: 1.1,
      position: [660, 140],
      parameters: {
        respondWith: "json",
        responseBody: '={"error":"unauthorized"}',
        options: { responseCode: 401 },
      },
    },
    {
      id: id(wf),
      name: "Accept (202)",
      type: "n8n-nodes-base.respondToWebhook",
      typeVersion: 1.1,
      position: [660, -140],
      parameters: {
        respondWith: "json",
        responseBody: '={"accepted":true}',
        options: { responseCode: 202 },
      },
    },
    {
      id: id(wf),
      name: "Skip repeated events",
      type: "n8n-nodes-base.removeDuplicates",
      typeVersion: 2,
      position: [880, -140],
      parameters: {
        operation: "removeItemsSeenInPreviousExecutions",
        logic: "removeItemsWithAlreadySeenKeyValues",
        dedupeValue: "={{ $json.eventId }}",
        options: { scope: "workflow" },
      },
    },
    code(
      wf,
      "Send notification (mock)",
      [1100, -140],
      `${MASK}
// Mock delivery: writes the message to the n8n log. Swap this node for an
// email/SMS/WhatsApp node in production; the input already has what it needs.
const SUBJECT = {
  'loan.requested': (j) => j.counterpartFirstName + ' asked to borrow your ' + j.toolName,
  'loan.approved': (j) => j.counterpartFirstName + ' approved your request for the ' + j.toolName,
  'loan.declined': (j) => 'Your request for the ' + j.toolName + ' was declined',
  'loan.cancelled': (j) => j.counterpartFirstName + ' withdrew their request for your ' + j.toolName,
  'loan.returned': (j) => 'The ' + j.toolName + ' loan is closed. Thanks for returning it',
};
const j = $json;
const subject = (SUBJECT[j.event] || (() => 'LendLoop update'))(j);
console.log('[lendloop] notify ' + mask(j.recipientEmail) + ': Hi ' + j.recipientFirstName + ', ' + subject + ' (' + j.startDate + ' to ' + j.endDate + ')');
return { json: { eventId: j.eventId, loanId: j.loanId, event: j.event, channel: 'log' } };`,
      { mode: "runOnceForEachItem" },
    ),
    code(
      wf,
      "Sign write-back",
      [1320, -140],
      `${SIGN}
return { json: signBody({
  idempotencyKey: 'notification_sent:' + $json.eventId,
  kind: 'notification_sent',
  loanId: $json.loanId,
  detail: $json.event + ' via ' + $json.channel,
  occurredAt: new Date().toISOString(),
}) };`,
      { mode: "runOnceForEachItem" },
    ),
    postToConvex(wf, "Write status to Convex", [1540, -140], "/n8n/events"),
  ];
  return workflow({
    wfId: IDS.notify,
    name: "LendLoop · Request notification",
    description:
      "Convex calls this webhook when a loan request is created or changes status. Verifies the HMAC, answers 202, drops repeats, sends a (mock) notification and writes notification_sent back to Convex.",
    nodes,
    connections: {
      "Loan event webhook": link(["Verify signature"]),
      "Verify signature": link(["Signature valid?"]),
      "Signature valid?": link(["Accept (202)"], ["Reject (401)"]),
      "Accept (202)": link(["Skip repeated events"]),
      "Skip repeated events": link(["Send notification (mock)"]),
      "Send notification (mock)": link(["Sign write-back"]),
      "Sign write-back": link(["Write status to Convex"]),
    },
  });
})();

// ---- 2. Daily overdue reminder -------------------------------------------

const overdue = (() => {
  const wf = "2b000000";
  const nodes = [
    {
      id: id(wf),
      name: "Every day at 09:00",
      type: "n8n-nodes-base.scheduleTrigger",
      typeVersion: 1.2,
      position: [0, 0],
      parameters: { rule: { interval: [{ field: "cronExpression", expression: "0 9 * * *" }] } },
    },
    {
      id: id(wf),
      name: "Run now (manual / CLI)",
      type: "n8n-nodes-base.manualTrigger",
      typeVersion: 1,
      position: [0, 180],
      parameters: {},
    },
    code(
      wf,
      "Sign fetch request",
      [220, 0],
      `${SIGN}\nreturn [{ json: signBody({ requestedAt: new Date().toISOString() }) }];`,
    ),
    postToConvex(wf, "Fetch overdue loans", [440, 0], "/n8n/overdue-loans"),
    code(
      wf,
      "One item per loan",
      [660, 0],
      `const loans = $input.first().json.loans || [];
console.log('[lendloop] ' + loans.length + ' overdue loan(s) to remind');
return loans.map((loan) => ({ json: loan }));`,
    ),
    code(
      wf,
      "Send reminder (mock)",
      [880, 0],
      `${MASK}
// Mock delivery to the n8n log. Set LENDLOOP_SIMULATE_REMINDER_FAILURE=true to
// exercise the failure branch (reminder_failed is written back instead).
if ($env.LENDLOOP_SIMULATE_REMINDER_FAILURE === 'true') throw new Error('Simulated delivery failure');
const l = $json;
console.log('[lendloop] remind ' + mask(l.borrower.email) + ': Hi ' + l.borrower.firstName + ', the ' + l.toolName + ' was due back on ' + l.endDate + ' (' + l.daysOverdue + ' day(s) ago).');
return { json: { loanId: l.loanId, reminderKey: l.reminderKey, ok: true } };`,
      { mode: "runOnceForEachItem", onError: "continueErrorOutput" },
    ),
    code(
      wf,
      "Sign reminder_sent",
      [1100, -100],
      `${SIGN}
return { json: signBody({
  idempotencyKey: $json.reminderKey,
  kind: 'reminder_sent',
  loanId: $json.loanId,
  occurredAt: new Date().toISOString(),
}) };`,
      { mode: "runOnceForEachItem" },
    ),
    code(
      wf,
      "Sign reminder_failed",
      [1100, 100],
      `${SIGN}
// On the error branch the input item is the loan that failed.
const loan = $('One item per loan').item.json;
return { json: signBody({
  idempotencyKey: 'failed:' + loan.reminderKey,
  kind: 'reminder_failed',
  loanId: loan.loanId,
  detail: String(($json.error && $json.error.message) || $json.error || 'delivery failed').slice(0, 200),
  occurredAt: new Date().toISOString(),
}) };`,
      { mode: "runOnceForEachItem" },
    ),
    postToConvex(wf, "Write status to Convex", [1320, 0], "/n8n/events"),
  ];
  return workflow({
    wfId: IDS.overdue,
    name: "LendLoop · Daily overdue reminder",
    description:
      "Every morning: fetch overdue loans from Convex (signed), remind each borrower (mock), and write reminder_sent or reminder_failed back. Write-backs carry a per-loan-per-day idempotency key.",
    nodes,
    connections: {
      "Every day at 09:00": link(["Sign fetch request"]),
      "Run now (manual / CLI)": link(["Sign fetch request"]),
      "Sign fetch request": link(["Fetch overdue loans"]),
      "Fetch overdue loans": link(["One item per loan"]),
      "One item per loan": link(["Send reminder (mock)"]),
      "Send reminder (mock)": link(["Sign reminder_sent"], ["Sign reminder_failed"]),
      "Sign reminder_sent": link(["Write status to Convex"]),
      "Sign reminder_failed": link(["Write status to Convex"]),
    },
  });
})();

// ---- 3. Error handler -----------------------------------------------------

const errors = (() => {
  const wf = "3c000000";
  const nodes = [
    {
      id: id(wf),
      name: "On workflow error",
      type: "n8n-nodes-base.errorTrigger",
      typeVersion: 1,
      position: [0, 0],
      parameters: {},
    },
    code(
      wf,
      "Summarise error",
      [220, 0],
      `${SIGN}
// Only the workflow, node and error message are reported: no payload data.
const e = $input.first().json;
const execution = e.execution || {};
const trigger = e.trigger || {};
const workflow = (e.workflow && e.workflow.name) || 'unknown workflow';
const node = execution.lastNodeExecuted || (trigger.error && trigger.error.node && trigger.error.node.name) || 'unknown node';
const message = String((execution.error && execution.error.message) || (trigger.error && trigger.error.message) || 'unknown error').slice(0, 200);
const detail = workflow + ' failed at "' + node + '": ' + message;
console.error('[lendloop] ' + detail);
const key = 'workflow_error:' + (execution.id || (workflow + ':' + new Date().toISOString().slice(0, 16)));
return [{ json: signBody({ idempotencyKey: key, kind: 'workflow_error', detail, occurredAt: new Date().toISOString() }) }];`,
    ),
    postToConvex(wf, "Report to Convex", [440, 0], "/n8n/events"),
  ];
  return workflow({
    wfId: IDS.errors,
    name: "LendLoop · Error handler",
    description:
      "Error workflow for the other two. Logs the failure and records a workflow_error event in Convex so admins see it on the Automation errors tab.",
    nodes,
    connections: {
      "On workflow error": link(["Summarise error"]),
      "Summarise error": link(["Report to Convex"]),
    },
    isErrorHandler: true,
  });
})();

mkdirSync(OUT, { recursive: true });
for (const [file, wf] of [
  ["lendloop-request-notification.json", notify],
  ["lendloop-daily-overdue-reminder.json", overdue],
  ["lendloop-error-handler.json", errors],
]) {
  writeFileSync(join(OUT, file), JSON.stringify(wf, null, 2) + "\n");
  console.log(`wrote n8n/workflows/${file}`);
}
