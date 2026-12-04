"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ACTIVITY_LABEL, errorMessage, timeAgo } from "@/lib/format";
import { Empty, ErrorText, Loading } from "../ui";
import { AllLoans } from "./LoanLists";

type Section = "loans" | "listings" | "members" | "automation";

export function AdminPanel() {
  const [section, setSection] = useState<Section>("loans");
  const tabs: [Section, string][] = [
    ["loans", "All loans"],
    ["listings", "Listings"],
    ["members", "Members"],
    ["automation", "Automation errors"],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {tabs.map(([key, label]) => (
          <button key={key} className={section === key ? "btn-ink" : "btn-ghost"} onClick={() => setSection(key)}>
            {label}
          </button>
        ))}
      </div>
      {section === "loans" ? <AllLoans /> : null}
      {section === "listings" ? <Listings /> : null}
      {section === "members" ? <Members /> : null}
      {section === "automation" ? <Failures /> : null}
    </div>
  );
}

function Listings() {
  const tools = useQuery(api.tools.listForAdmin);
  const remove = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);
  if (tools === undefined) return <Loading />;
  if (tools.length === 0) return <Empty>No active listings.</Empty>;
  return (
    <div>
      <ErrorText message={error} />
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
        {tools.map((t) => (
          <li key={t._id} className="flex items-center justify-between gap-3 p-3">
            <div>
              <p className="font-medium">{t.name}</p>
              <p className="text-xs text-muted">
                {t.category} · {t.ownerName} · listed {timeAgo(t.createdAt)}
              </p>
            </div>
            <button
              className="btn-danger"
              onClick={async () => {
                if (!confirm(`Remove "${t.name}" from the board?`)) return;
                try {
                  await remove({ toolId: t._id });
                } catch (err) {
                  setError(errorMessage(err));
                }
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Members() {
  const users = useQuery(api.users.listForAdmin);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const [error, setError] = useState<string | null>(null);
  if (users === undefined) return <Loading />;
  const toggle = async (userId: Id<"users">, trusted: boolean) => {
    try {
      await setTrusted({ userId, trusted });
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <div>
      <ErrorText message={error} />
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
        {users.map((u) => (
          <li key={u._id} className="flex items-center justify-between gap-3 p-3">
            <div>
              <p className="font-medium">
                {u.name} {u.role === "admin" ? <span className="text-xs text-accent">admin</span> : null}
              </p>
              <p className="text-xs text-muted">{u.email ?? "no email"}</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={u.trustedLender} onChange={(e) => toggle(u._id, e.target.checked)} />
              Trusted Lender
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Failures() {
  const failures = useQuery(api.automation.recentFailures);
  if (failures === undefined) return <Loading />;
  if (failures.length === 0) return <Empty>No automation failures. All quiet.</Empty>;
  return (
    <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
      {failures.map((f) => (
        <li key={f._id} className="p-3 text-sm">
          <p className="font-medium text-accent">
            {ACTIVITY_LABEL[f.kind]} · {timeAgo(f.at)}
          </p>
          {f.detail ? <p className="mt-1 break-words font-mono text-xs text-muted">{f.detail}</p> : null}
        </li>
      ))}
    </ul>
  );
}
