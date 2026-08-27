"use client";

import { useEffect, useMemo, useState } from "react";
import { NepaliDatePicker } from "@/components/NepaliDatePicker";
import {
  type BsDate,
  bsToIsoDay,
  daysInBsMonth,
  formatBs,
  formatUtcTime,
  timestampToBs,
  todayBs,
} from "@/lib/nepaliDate";

type EventKind = "identified" | "unrecognised" | "system";

interface PunchRow {
  id: string;
  employeeNo: string | null;
  fullname: string | null;
  linked: boolean;
  kind: EventKind;
  kindLabel: string;
  kindHint: string;
  timestamp: string;
  major: number;
  minor: number;
  verifyMode: string | null;
  attendanceStatus: string | null;
  serialNo: number;
}

interface StaffOption {
  id: string;
  fullname: string;
  employeeNo: string;
}

type Mode = "day" | "month" | "range" | "all";

const KINDS: { value: EventKind | ""; label: string }[] = [
  { value: "", label: "All events" },
  { value: "identified", label: "Recognised" },
  { value: "unrecognised", label: "Not recognised" },
  { value: "system", label: "Device events" },
];

const kindBadge: Record<EventKind, string> = {
  identified: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200",
  unrecognised: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  system: "bg-black/[.06] text-zinc-600 dark:bg-white/[.1] dark:text-zinc-300",
};

const MODES: { value: Mode; label: string }[] = [
  { value: "day", label: "Date" },
  { value: "month", label: "Monthly" },
  { value: "range", label: "Custom Range" },
  { value: "all", label: "All" },
];

const PAGE_SIZES = [25, 50, 100, 200];

const tabClass = (active: boolean) =>
  active
    ? "rounded-md bg-black px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-black"
    : "rounded-md border border-black/[.12] px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.16] dark:text-zinc-300 dark:hover:bg-white/[.06]";

const selectClass =
  "rounded-md border border-black/[.12] bg-white px-2 py-1.5 text-sm text-black focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50";

const pageButtonClass =
  "rounded-md border border-black/[.12] px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-black/[.04] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:border-white/[.16] dark:text-zinc-300 dark:hover:bg-white/[.06]";

export function PunchExplorer() {
  const [mode, setMode] = useState<Mode>("day");
  const [dayBs, setDayBs] = useState<BsDate>(todayBs());
  const [monthBs, setMonthBs] = useState<BsDate>(todayBs());
  const [rangeFrom, setRangeFrom] = useState<BsDate>(todayBs());
  const [rangeTo, setRangeTo] = useState<BsDate>(todayBs());

  const [employeeNo, setEmployeeNo] = useState<string>("");
  const [kind, setKind] = useState<EventKind | "">("");
  const [staffList, setStaffList] = useState<StaffOption[]>([]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [rows, setRows] = useState<PunchRow[]>([]);
  const [unrecognisedInRange, setUnrecognisedInRange] = useState(0);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/staff?pageSize=100")
      .then((res) => res.json())
      .then((body) => setStaffList(body.data ?? []))
      .catch(() => {
        /* staff filter simply stays unavailable */
      });
  }, []);

  const range = useMemo(() => {
    if (mode === "day") {
      const iso = bsToIsoDay(dayBs);
      return { from: iso, to: iso };
    }
    if (mode === "month") {
      const lastDay = daysInBsMonth(monthBs.year, monthBs.month);
      return {
        from: bsToIsoDay({ ...monthBs, day: 1 }),
        to: bsToIsoDay({ ...monthBs, day: lastDay }),
      };
    }
    if (mode === "range") {
      const fromIso = bsToIsoDay(rangeFrom);
      const toIso = bsToIsoDay(rangeTo);
      return fromIso <= toIso
        ? { from: fromIso, to: toIso }
        : { from: toIso, to: fromIso };
    }
    return { from: undefined, to: undefined };
  }, [mode, dayBs, monthBs, rangeFrom, rangeTo]);

  const filterKey = `${range.from ?? ""}|${range.to ?? ""}|${employeeNo}|${kind}|${pageSize}`;
  const [lastFilterKey, setLastFilterKey] = useState(filterKey);
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey);
    setPage(1);
  }

  useEffect(() => {
    const controller = new AbortController();

    const params = new URLSearchParams();
    if (range.from) params.set("from", range.from);
    if (range.to) params.set("to", range.to);
    if (employeeNo) params.set("employeeNo", employeeNo);
    if (kind) params.set("kind", kind);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));

    Promise.resolve()
      .then(() => {
        setLoading(true);
        setError(null);
      })
      .then(() => fetch(`/api/punches?${params.toString()}`, { signal: controller.signal }))
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load punches");
        return res.json();
      })
      .then((body) => {
        setRows(body.data ?? []);
        setUnrecognisedInRange(body.unrecognisedInRange ?? 0);
        setTotal(body.total ?? 0);
        setTotalPages(body.totalPages ?? 1);
      })
      .catch((err) => {
        if (err.name !== "AbortError") setError("Could not load device punches.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [range.from, range.to, employeeNo, kind, page, pageSize]);

  const rangeStart = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, total);

  const unlinked = rows.filter((row) => row.employeeNo && !row.linked).length;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        Every event the terminal recorded, exactly as it sent it — no
        check-in/check-out interpretation applied. This is the only page that can show
        what the Attendance page is missing: an attempt where nobody was recognised
        produces no check-in at all, so there it is indistinguishable from someone who
        never came in.
      </p>

      <div className="flex flex-wrap gap-2">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            className={tabClass(mode === m.value)}
            onClick={() => setMode(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-black/[.08] bg-white p-4 dark:border-white/[.145] dark:bg-zinc-950">
        {mode === "day" && (
          <NepaliDatePicker value={dayBs} onChange={setDayBs} granularity="day" />
        )}
        {mode === "month" && (
          <NepaliDatePicker value={monthBs} onChange={setMonthBs} granularity="month" />
        )}
        {mode === "range" && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-zinc-500 dark:text-zinc-400">From</span>
            <NepaliDatePicker value={rangeFrom} onChange={setRangeFrom} granularity="day" />
            <span className="text-sm text-zinc-500 dark:text-zinc-400">To</span>
            <NepaliDatePicker value={rangeTo} onChange={setRangeTo} granularity="day" />
          </div>
        )}
        {mode === "all" && (
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            Showing all recorded punches
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label className="text-sm text-zinc-500 dark:text-zinc-400" htmlFor="punch-kind-filter">
              Show
            </label>
            <select
              id="punch-kind-filter"
              className={selectClass}
              value={kind}
              onChange={(e) => setKind(e.target.value as EventKind | "")}
            >
              {KINDS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-sm text-zinc-500 dark:text-zinc-400" htmlFor="punch-staff-filter">
              Staff
            </label>
            <select
              id="punch-staff-filter"
              className={selectClass}
              value={employeeNo}
              onChange={(e) => setEmployeeNo(e.target.value)}
            >
              <option value="">All staff</option>
              {staffList.map((person) => (
                <option key={person.id} value={person.employeeNo}>
                  {person.fullname}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {unrecognisedInRange > 0 && kind !== "unrecognised" && (
        <div className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <p>
            {unrecognisedInRange} event
            {unrecognisedInRange === 1 ? "" : "s"} in this range where the terminal recognised
            nobody. No attendance can be derived from those.
          </p>
          <p className="mt-1 text-xs">
            A run of them, seconds apart, is one person trying repeatedly and failing — almost
            always because they have no face or card enrolled. Check the Staff page for anyone
            marked &ldquo;cannot clock in&rdquo;.
          </p>
        </div>
      )}

      {unlinked > 0 && (
        <p className="rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {unlinked} event{unlinked === 1 ? "" : "s"} on this page name an employee number with no
          staff record here, so no report can attribute them. Add them from the Staff page.
        </p>
      )}

      <div className="flex items-center justify-between text-sm text-zinc-500 dark:text-zinc-400">
        <span>
          {loading
            ? "Loading…"
            : total === 0
              ? "No records"
              : `Showing ${rangeStart}–${rangeEnd} of ${total}`}
        </span>
        <div className="flex items-center gap-2">
          <label htmlFor="punch-page-size">Rows per page</label>
          <select
            id="punch-page-size"
            className={selectClass}
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-black/[.08] dark:border-white/[.145]">
        <table className="w-full text-left text-sm">
          <thead className="bg-black/[.03] dark:bg-white/[.06]">
            <tr>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Event</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Name</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Emp. No</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Date (BS)</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Time</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Verify</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">
                Attendance
              </th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">
                major/minor
              </th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Serial</th>
            </tr>
          </thead>
          <tbody>
            {!loading && rows.length === 0 && (
              <tr>
                <td
                  colSpan={9}
                  className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400"
                >
                  No punches for this filter.
                </td>
              </tr>
            )}
            {rows.map((punch) => (
              <tr
                key={punch.id}
                className="border-t border-black/[.08] dark:border-white/[.145]"
              >
                <td className="px-4 py-2">
                  <span
                    className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${kindBadge[punch.kind]}`}
                    title={punch.kindHint}
                  >
                    {punch.kindLabel}
                  </span>
                </td>
                <td className="px-4 py-2 text-black dark:text-zinc-50">
                  {punch.fullname ?? (
                    <span className="text-zinc-400 dark:text-zinc-500">
                      {punch.kind === "unrecognised" ? "nobody recognised" : "—"}
                    </span>
                  )}
                  {punch.employeeNo && !punch.linked && (
                    <span
                      className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                      title="No staff record here — excluded from attendance reports"
                    >
                      not in staff
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">
                  {punch.employeeNo ?? "—"}
                </td>
                <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">
                  {formatBs(timestampToBs(punch.timestamp))}
                </td>
                <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">
                  {formatUtcTime(punch.timestamp)}
                </td>
                <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">
                  {punch.verifyMode ?? "—"}
                </td>
                <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">
                  {punch.attendanceStatus && punch.attendanceStatus !== "undefined" ? (
                    <span className="text-green-600 dark:text-green-400">
                      {punch.attendanceStatus}
                    </span>
                  ) : (
                    <span title="Device is not in attendance mode; check-in/out is derived by pairing">
                      —
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 font-mono text-xs text-zinc-600 dark:text-zinc-400">
                  {punch.major}/{punch.minor}
                </td>
                <td className="px-4 py-2 font-mono text-xs text-zinc-500 dark:text-zinc-500">
                  {punch.serialNo}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            className={pageButtonClass}
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </button>
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            className={pageButtonClass}
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
