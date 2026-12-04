"use client";

import { CATEGORIES } from "@/convex/lib/constants";
import { ACTIVITY_LABEL, timeAgo } from "@/lib/format";

export type Category = (typeof CATEGORIES)[number];

export function CategoryFilter({
  value,
  onChange,
}: {
  value: Category | undefined;
  onChange: (c: Category | undefined) => void;
}) {
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-sm transition ${
      active ? "border-ink bg-ink text-paper" : "border-line bg-card hover:border-ink"
    }`;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
      <button type="button" className={chip(value === undefined)} onClick={() => onChange(undefined)}>
        All
      </button>
      {CATEGORIES.map((c) => (
        <button key={c} type="button" className={chip(value === c)} onClick={() => onChange(c)}>
          {c}
        </button>
      ))}
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  requested: "bg-amber-100 text-amber-900",
  approved: "bg-emerald-100 text-emerald-900",
  declined: "bg-stone-200 text-stone-700",
  cancelled: "bg-stone-200 text-stone-700",
  returned: "bg-sky-100 text-sky-900",
  overdue: "bg-accent text-white",
};

export function StatusPill({ status, overdue }: { status: string; overdue?: boolean }) {
  const key = overdue ? "overdue" : status;
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[key]}`}>
      {overdue ? "Overdue" : status}
    </span>
  );
}

export function TrustedBadge() {
  return (
    <span
      title="Marked as a Trusted Lender by an admin"
      className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-[11px] font-medium text-ok"
    >
      Trusted Lender
    </span>
  );
}

export function Activity({ items }: { items: { kind: string; at: number }[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1 border-t border-line pt-2 text-xs text-muted">
      {items.map((e, i) => (
        <li key={i} className="flex items-center gap-2">
          <span
            className={`h-1.5 w-1.5 rounded-full ${e.kind.endsWith("failed") || e.kind === "workflow_error" ? "bg-accent" : "bg-ok"}`}
          />
          {ACTIVITY_LABEL[e.kind] ?? e.kind} {timeAgo(e.at)}
        </li>
      ))}
    </ul>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-line p-8 text-center text-muted">{children}</p>;
}

export function Loading() {
  return <p className="p-8 text-center text-muted">Loading…</p>;
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-2 text-sm text-accent">
      {message}
    </p>
  );
}
