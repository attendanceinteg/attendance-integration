import { DeviceStatus } from "@/components/DeviceStatus";

export default function DevicePage() {
  return (
    <div className="flex flex-1 flex-col items-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
        <h1 className="text-2xl font-semibold text-black dark:text-zinc-50">Terminal</h1>
        <DeviceStatus />
      </main>
    </div>
  );
}
