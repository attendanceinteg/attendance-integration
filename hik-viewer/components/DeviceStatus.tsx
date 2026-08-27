"use client";

import { useCallback, useEffect, useState } from "react";
import { buttonClass, cardClass, ghostButtonClass } from "@/components/ui";

interface DeviceRow {
  id: string;
  name: string;
  host: string;
  model: string | null;
  firmwareVersion: string | null;
  serialNumber: string | null;
  lastCursor: string | null;
  lastSeenAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  punches: number;
  latestPunchAt: string | null;
  unidentifiedLast7Days: number;
  enrolledOnDevice: number;
}

interface AgentHealth {
  healthy?: boolean;
  state?: string;
  haltedOnAuth?: boolean;
  secondsSinceLastSuccess?: number | null;
  lastError?: string | null;
}

function ago(timestamp: string | null): string {
  if (!timestamp) return "never";
  const seconds = Math.round((Date.now() - new Date(timestamp).getTime()) / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

/**
 * Whether attendance is actually being collected.
 *
 * The worst failure in this system is silent: the poller stops, nobody
 * notices, and a week of attendance is missing with no gap visible anywhere —
 * an empty day looks exactly like a day nobody came in.
 */
export function DeviceStatus() {
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [agent, setAgent] = useState<AgentHealth | null>(null);
  const [agentReachable, setAgentReachable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/device");
      const body = await response.json();
      setDevices(body.data ?? []);
      setAgent(body.agent ?? null);
      setAgentReachable(body.agentReachable !== false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const resync = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      const response = await fetch("/api/roster", { method: "POST" });
      const body = await response.json();
      setNotice(response.ok ? "Roster re-read from the terminal." : (body.error ?? "Sync failed"));
      load();
    } catch {
      setNotice("Could not reach hik-agent.");
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading…</p>;
  }

  return (
    <div className="flex flex-col gap-5">
      {agent?.haltedOnAuth && (
        <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          <p className="font-semibold">Collection has stopped — the terminal refused the agent&apos;s password.</p>
          <p className="mt-1">
            Polling will not resume on its own, and that is deliberate: retrying a rejected
            password locks the admin account for about 30 minutes, which would take attendance
            down for everyone. Fix <span className="font-mono">HIK_PASS</span> in hik-agent&apos;s{" "}
            <span className="font-mono">.env</span> and restart it.
          </p>
        </div>
      )}

      {!agentReachable && (
        <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <p className="font-semibold">hik-agent is not answering.</p>
          <p className="mt-1">
            Anything below is the last state written to the database, not live. ISAPI is
            LAN-only, so the agent has to be running on a machine on the terminal&apos;s network.
          </p>
        </div>
      )}

      {notice && (
        <p className="rounded-md bg-black/[.04] px-4 py-2 text-sm text-zinc-700 dark:bg-white/[.08] dark:text-zinc-300">
          {notice}
        </p>
      )}

      {devices.length === 0 && (
        <p className={`${cardClass} p-4 text-sm text-zinc-600 dark:text-zinc-400`}>
          No terminal has registered yet. Start hik-agent — it writes its own row on startup, and
          until it does this dashboard has nothing to scope attendance to.
        </p>
      )}

      {devices.map((device) => (
        <section key={device.id} className={`${cardClass} p-4`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-black dark:text-zinc-50">{device.name}</h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {device.model ?? "unknown model"} · firmware {device.firmwareVersion ?? "?"} ·{" "}
                {device.host}
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" className={ghostButtonClass} onClick={load}>
                Refresh
              </button>
              <button type="button" className={buttonClass} onClick={resync} disabled={syncing}>
                {syncing ? "Reading…" : "Re-read roster"}
              </button>
            </div>
          </div>

          <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Last successful poll", ago(device.lastSuccessAt)],
              ["Latest punch", ago(device.latestPunchAt)],
              ["Punches stored", String(device.punches)],
              ["Enrolled on terminal", String(device.enrolledOnDevice)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
                <dd className="text-sm font-medium text-black dark:text-zinc-50">{value}</dd>
              </div>
            ))}
          </dl>

          {device.unidentifiedLast7Days > 0 && (
            <p className="mt-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              {device.unidentifiedLast7Days} access attempt
              {device.unidentifiedLast7Days === 1 ? "" : "s"} in the last 7 days where the
              terminal recognised nobody. If that number is climbing, someone is trying to clock
              in with no credential enrolled — their attendance is being lost, not merely
              mis-recorded.
            </p>
          )}

          {device.lastError && (
            <div className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
              <p className="font-medium">
                Last error{device.consecutiveFailures > 0 && ` (${device.consecutiveFailures} in a row)`}
              </p>
              <p className="mt-1 font-mono text-xs">{device.lastError}</p>
            </div>
          )}

          <p className="mt-4 font-mono text-xs text-zinc-400 dark:text-zinc-600">
            {device.id}
          </p>
        </section>
      ))}
    </div>
  );
}
