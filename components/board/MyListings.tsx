"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CATEGORIES, CONDITIONS, LIMITS } from "@/convex/lib/constants";
import { errorMessage, formatDate } from "@/lib/format";
import { Empty, ErrorText, Loading } from "../ui";

type ToolInput = {
  name: string;
  category: (typeof CATEGORIES)[number];
  condition: (typeof CONDITIONS)[number];
  description: string;
};

const EMPTY: ToolInput = { name: "", category: "Power tools", condition: "good", description: "" };

export function MyListings() {
  const tools = useQuery(api.tools.myListings);
  const create = useMutation(api.tools.create);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);

  return (
    <div className="space-y-4">
      {adding ? (
        <ToolForm
          title="List a tool"
          initial={EMPTY}
          submitLabel="Add to the board"
          onCancel={() => setAdding(false)}
          onSubmit={async (input) => {
            await create(input);
            setAdding(false);
          }}
        />
      ) : (
        <button className="btn-ink" onClick={() => setAdding(true)}>
          + List a tool
        </button>
      )}

      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>You haven&apos;t listed anything yet.</Empty>
      ) : (
        <ul className="space-y-3">
          {tools.map((t) =>
            editing === t._id ? (
              <li key={t._id}>
                <EditTool tool={t} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={t._id} className="card flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{t.name}</h3>
                  <p className="text-xs text-muted">
                    {t.category} · {t.condition}
                    {t.onLoanUntil ? ` · out until ${formatDate(t.onLoanUntil)}` : ""}
                    {t.pendingRequests
                      ? ` · ${t.pendingRequests} pending request${t.pendingRequests > 1 ? "s" : ""}`
                      : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button className="btn-ghost" onClick={() => setEditing(t._id)}>
                    Edit
                  </button>
                  <RemoveButton toolId={t._id} />
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function EditTool({ tool, onDone }: { tool: ToolInput & { _id: Id<"tools"> }; onDone: () => void }) {
  const update = useMutation(api.tools.update);
  return (
    <ToolForm
      title="Edit listing"
      initial={tool}
      submitLabel="Save changes"
      onCancel={onDone}
      onSubmit={async (input) => {
        await update({ toolId: tool._id, ...input });
        onDone();
      }}
    />
  );
}

function RemoveButton({ toolId }: { toolId: Id<"tools"> }) {
  const remove = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <button
        className="btn-danger"
        onClick={async () => {
          if (!confirm("Remove this listing? Pending requests will be declined.")) return;
          try {
            await remove({ toolId });
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        Remove
      </button>
      <ErrorText message={error} />
    </div>
  );
}

function ToolForm({
  title,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  title: string;
  initial: ToolInput;
  submitLabel: string;
  onSubmit: (input: ToolInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<ToolInput>({
    name: initial.name,
    category: initial.category,
    condition: initial.condition,
    description: initial.description,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="card grid gap-3 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSubmit(form);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3 className="font-semibold sm:col-span-2">{title}</h3>
      <label className="sm:col-span-2">
        <span className="label">Name</span>
        <input
          className="field"
          value={form.name}
          maxLength={LIMITS.toolName}
          placeholder="Cordless drill"
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          required
        />
      </label>
      <label>
        <span className="label">Category</span>
        <select
          className="field"
          value={form.category}
          onChange={(e) => setForm({ ...form, category: e.target.value as ToolInput["category"] })}
        >
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label>
        <span className="label">Condition</span>
        <select
          className="field capitalize"
          value={form.condition}
          onChange={(e) => setForm({ ...form, condition: e.target.value as ToolInput["condition"] })}
        >
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label className="sm:col-span-2">
        <span className="label">Description</span>
        <textarea
          className="field min-h-20"
          value={form.description}
          maxLength={LIMITS.description}
          placeholder="Comes with two batteries and a bit set."
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <button className="btn-ink" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="sm:col-span-2">
        <ErrorText message={error} />
      </div>
    </form>
  );
}
