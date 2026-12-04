"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { errorMessage, formatDate, todayIso } from "@/lib/format";
import { CategoryFilter, Empty, ErrorText, Loading, TrustedBadge, type Category } from "../ui";

export function BrowseTools() {
  const [category, setCategory] = useState<Category | undefined>();
  const tools = useQuery(api.tools.list, { category });

  return (
    <div className="space-y-4">
      <CategoryFilter value={category} onChange={setCategory} />
      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>No tools in this category yet.</Empty>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {tools.map((t) => (
            <li key={t._id} className="card flex flex-col">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{t.name}</h3>
                  <p className="text-xs text-muted">
                    {t.category} · {t.condition} condition
                  </p>
                </div>
                {t.onLoanUntil ? (
                  <span className="shrink-0 rounded-full bg-paper px-2.5 py-0.5 text-xs text-muted">
                    Out until {formatDate(t.onLoanUntil)}
                  </span>
                ) : null}
              </div>
              {t.description ? <p className="mt-2 text-sm">{t.description}</p> : null}
              <div className="mt-3 flex items-center gap-2 text-xs text-muted">
                Lent by {t.isMine ? "you" : t.ownerFirstName}
                {t.ownerTrusted ? <TrustedBadge /> : null}
              </div>
              {t.isMine ? null : <RequestForm toolId={t._id} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestForm({ toolId }: { toolId: Id<"tools"> }) {
  const request = useMutation(api.loans.request);
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(todayIso());
  const [end, setEnd] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done) return <p className="mt-3 text-sm text-ok">Request sent. You&apos;ll find it under My requests.</p>;
  if (!open) {
    return (
      <button className="btn-ink mt-4 self-start" onClick={() => setOpen(true)}>
        Ask to borrow
      </button>
    );
  }
  return (
    <form
      className="mt-4 grid grid-cols-2 gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await request({ toolId, startDate: start, endDate: end });
          setDone(true);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        <span className="label">From</span>
        <input
          type="date"
          className="field"
          value={start}
          min={todayIso()}
          onChange={(e) => setStart(e.target.value)}
          required
        />
      </label>
      <label>
        <span className="label">Until</span>
        <input
          type="date"
          className="field"
          value={end}
          min={start}
          onChange={(e) => setEnd(e.target.value)}
          required
        />
      </label>
      <div className="col-span-2 flex gap-2">
        <button className="btn-ink" disabled={busy}>
          {busy ? "Sending…" : "Send request"}
        </button>
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <div className="col-span-2">
        <ErrorText message={error} />
      </div>
    </form>
  );
}
