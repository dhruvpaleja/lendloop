"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";

/**
 * Makes sure the signed-in Clerk user has a row in Convex, then returns it.
 * `me` is undefined while loading and null when signed out.
 */
export function useStoreUser() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [stored, setStored] = useState(false);
  const me = useQuery(api.users.me, isAuthenticated && stored ? {} : "skip");

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    store()
      .then(() => !cancelled && setStored(true))
      .catch(() => !cancelled && setStored(false));
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, store]);

  if (isLoading || (isAuthenticated && (!stored || me === undefined))) return { me: undefined };
  if (!isAuthenticated) return { me: null };
  return { me: me ?? null };
}
