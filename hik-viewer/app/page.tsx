import { AttendanceExplorer } from "@/components/AttendanceExplorer";

export default function Home() {
  return (
    <div className="flex flex-col flex-1 items-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex flex-1 w-full max-w-4xl flex-col gap-6 py-10 px-6">
        <h1 className="text-2xl font-semibold text-black dark:text-zinc-50">
          Attendance
        </h1>
        <AttendanceExplorer />
      </main>
    </div>
  );
}
