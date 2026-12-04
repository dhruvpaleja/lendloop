"use client";

import type { FunctionReturnType } from "convex/server";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage, formatDate, timeAgo } from "@/lib/format";
import { Activity, Empty, ErrorText, Loading, StatusPill, TrustedBadge } from "../ui";

type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];

function LoanCard({ loan, who, actions }: { loan: Loan; who: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <li className="card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">
            {loan.toolName}
            {loan.toolRemoved ? <span className="ml-2 text-xs font-normal text-muted">(listing removed)</span> : null}
          </h3>
          <p className="text-sm text-muted">
            {formatDate(loan.startDate)} → {formatDate(loan.endDate)} · {who} · asked {timeAgo(loan.createdAt)}
          </p>
        </div>
        <StatusPill status={loan.status} overdue={loan.overdue} />
      </div>
      {actions}
      <Activity items={loan.activity} />
    </li>
  );
}

function useRun() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run };
}

export function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  if (loans === undefined) return <Loading />;
  if (loans.length === 0) return <Empty>You haven&apos;t asked to borrow anything yet.</Empty>;
  return (
    <ul className="space-y-3">
      {loans.map((l) => (
        <LoanCard
          key={l._id}
          loan={l}
          who={
            <span className="inline-flex items-center gap-1.5">
              from {l.lenderName} {l.lenderTrusted ? <TrustedBadge /> : null}
            </span>
          }
          actions={l.status === "requested" ? <CancelAction loanId={l._id} /> : null}
        />
      ))}
    </ul>
  );
}

function CancelAction({ loanId }: { loanId: Loan["_id"] }) {
  const cancel = useMutation(api.loans.cancel);
  const { error, busy, run } = useRun();
  return (
    <div className="mt-3">
      <button className="btn-ghost" disabled={busy} onClick={() => run(() => cancel({ loanId }))}>
        Withdraw request
      </button>
      <ErrorText message={error} />
    </div>
  );
}

export function IncomingRequests() {
  const loans = useQuery(api.loans.incoming);
  if (loans === undefined) return <Loading />;
  if (loans.length === 0) return <Empty>No one has asked to borrow your tools yet.</Empty>;
  return (
    <ul className="space-y-3">
      {loans.map((l) => (
        <LoanCard key={l._id} loan={l} who={<>for {l.borrowerName}</>} actions={<OwnerActions loan={l} />} />
      ))}
    </ul>
  );
}

function OwnerActions({ loan }: { loan: Loan }) {
  const decide = useMutation(api.loans.decide);
  const markReturned = useMutation(api.loans.markReturned);
  const { error, busy, run } = useRun();
  if (loan.status !== "requested" && loan.status !== "approved") return null;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {loan.status === "requested" ? (
          <>
            <button
              className="btn-ink"
              disabled={busy}
              onClick={() => run(() => decide({ loanId: loan._id, approve: true }))}
            >
              Approve
            </button>
            <button
              className="btn-ghost"
              disabled={busy}
              onClick={() => run(() => decide({ loanId: loan._id, approve: false }))}
            >
              Decline
            </button>
          </>
        ) : (
          <button className="btn-ink" disabled={busy} onClick={() => run(() => markReturned({ loanId: loan._id }))}>
            Mark returned
          </button>
        )}
      </div>
      <ErrorText message={error} />
    </div>
  );
}

export function AllLoans() {
  const loans = useQuery(api.loans.all);
  if (loans === undefined) return <Loading />;
  if (loans.length === 0) return <Empty>No loans yet.</Empty>;
  return (
    <ul className="space-y-3">
      {loans.map((l) => (
        <LoanCard
          key={l._id}
          loan={l}
          who={
            <>
              {l.lenderName} → {l.borrowerName}
            </>
          }
        />
      ))}
    </ul>
  );
}
