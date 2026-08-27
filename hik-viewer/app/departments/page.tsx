import { Suspense } from "react";
import { DepartmentManager } from "@/components/DepartmentManager";

function Loading() {
  return (
    <div className="flex flex-col flex-1 items-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex flex-1 w-full max-w-6xl flex-col gap-6 py-10 px-6">
        <h1 className="text-2xl font-semibold text-black dark:text-zinc-50">Departments</h1>
        <div className="text-center py-12 text-zinc-500 dark:text-zinc-400">Loading…</div>
      </main>
    </div>
  );
}

export default function DepartmentsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <div className="flex flex-col flex-1 items-center bg-zinc-50 font-sans dark:bg-black">
        <main className="flex flex-1 w-full max-w-6xl flex-col gap-6 py-10 px-6">
          <h1 className="text-2xl font-semibold text-black dark:text-zinc-50">Departments</h1>
          <DepartmentManager />
        </main>
      </div>
    </Suspense>
  );
}