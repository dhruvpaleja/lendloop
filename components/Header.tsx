"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import Link from "next/link";

export function Header() {
  return (
    <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
      <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <span aria-hidden className="grid h-7 w-7 place-items-center rounded-full bg-ink text-xs text-paper">
          ⟳
        </span>
        LendLoop
      </Link>
      <div className="flex items-center gap-3">
        <AuthLoading>
          <span className="h-8 w-20 animate-pulse rounded-full bg-line" />
        </AuthLoading>
        <Unauthenticated>
          <SignInButton mode="modal">
            <button className="btn-ink">Sign in</button>
          </SignInButton>
        </Unauthenticated>
        <Authenticated>
          <Link href="/board" className="btn-ghost">
            Open the board
          </Link>
          <UserButton />
        </Authenticated>
      </div>
    </header>
  );
}
