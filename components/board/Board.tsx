"use client";

import { useState } from "react";
import { useStoreUser } from "../useStoreUser";
import { Loading } from "../ui";
import { AdminPanel } from "./AdminPanel";
import { BrowseTools } from "./BrowseTools";
import { IncomingRequests, MyRequests } from "./LoanLists";
import { MyListings } from "./MyListings";

type View = "browse" | "listings" | "requests" | "incoming" | "admin";

const VIEWS: { key: View; label: string; adminOnly?: boolean }[] = [
  { key: "browse", label: "Browse" },
  { key: "listings", label: "My listings" },
  { key: "requests", label: "My requests" },
  { key: "incoming", label: "Incoming requests" },
  { key: "admin", label: "Admin", adminOnly: true },
];

export function Board() {
  const { me } = useStoreUser();
  const [view, setView] = useState<View>("browse");

  if (me === undefined) return <Loading />;
  if (me === null) return <p className="p-8 text-center text-muted">Please sign in to use the board.</p>;

  const isAdmin = me.role === "admin";
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Hi {me.name.split(" ")[0]}</h1>
        <p className="text-sm text-muted">
          {isAdmin ? "You're an admin." : "Lend what you have, borrow what you need."}
        </p>
      </div>
      <nav className="flex flex-wrap gap-2 border-b border-line pb-3" aria-label="Board views">
        {VIEWS.filter((v) => !v.adminOnly || isAdmin).map((v) => (
          <button
            key={v.key}
            aria-current={view === v.key ? "page" : undefined}
            className={view === v.key ? "btn-ink" : "btn-ghost"}
            onClick={() => setView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </nav>
      {view === "browse" ? <BrowseTools /> : null}
      {view === "listings" ? <MyListings /> : null}
      {view === "requests" ? <MyRequests /> : null}
      {view === "incoming" ? <IncomingRequests /> : null}
      {view === "admin" && isAdmin ? <AdminPanel /> : null}
    </div>
  );
}
