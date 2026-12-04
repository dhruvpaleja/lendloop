import { Board } from "@/components/board/Board";
import { Header } from "@/components/Header";

export default function BoardPage() {
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 pb-16">
        <Board />
      </main>
    </>
  );
}
