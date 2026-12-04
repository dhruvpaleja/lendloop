import { Header } from "@/components/Header";
import { PublicToolList } from "@/components/PublicToolList";

export default function Home() {
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 pb-16">
        <section className="py-10 sm:py-16">
          <p className="mb-3 text-sm font-medium uppercase tracking-widest text-accent">Neighbourhood tool library</p>
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Borrow the drill. Lend the ladder. Keep it on the street.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-muted">
            LendLoop is a shared board for the tools your neighbours already own. Sign in to list yours, ask to borrow
            one for a few days, and get a nudge when it&apos;s time to give it back.
          </p>
        </section>
        <h2 className="mb-4 text-sm font-medium uppercase tracking-widest text-muted">On the board now</h2>
        <PublicToolList />
      </main>
      <footer className="mx-auto w-full max-w-5xl px-5 py-6 text-xs text-muted">
        Visitors see tool names and categories only. Owners and details are visible after sign-in.
      </footer>
    </>
  );
}
