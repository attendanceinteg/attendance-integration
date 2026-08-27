import { Suspense } from "react";
import { PunchExplorer } from "@/components/PunchExplorer";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col flex-1 items-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex flex-1 w-full max-w-4xl flex-col gap-6 py-10 px-6">
        <h1 className="text-2xl font-semibold text-black dark:text-zinc-50">
          Terminal Events
        </h1>
        {children}
      </main>
    </div>
  );
}

export default function PunchesPage() {
  return (
    <Suspense
      fallback={
        <Shell>
          <div className="text-center py-12 text-zinc-500 dark:text-zinc-400">Loading…</div>
        </Shell>
      }
    >
      <Shell>
        <PunchExplorer />
      </Shell>
    </Suspense>
  );
}
