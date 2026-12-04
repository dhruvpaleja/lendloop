"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { CategoryFilter, Empty, Loading, type Category } from "./ui";

/** Read-only list for visitors: name and category only. */
export function PublicToolList() {
  const [category, setCategory] = useState<Category | undefined>();
  const tools = useQuery(api.tools.listPublic, { category });

  return (
    <section className="space-y-4">
      <CategoryFilter value={category} onChange={setCategory} />
      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>Nothing listed here yet. Sign in and be the first to lend something.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((t) => (
            <li key={t._id} className="card flex items-center justify-between gap-3">
              <span className="font-medium">{t.name}</span>
              <span className="shrink-0 rounded-full bg-paper px-2.5 py-0.5 text-xs text-muted">{t.category}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
