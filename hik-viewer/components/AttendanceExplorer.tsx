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

interface AttendanceRow {
  id: string;
  employeeNo: string;
  fullname: string | null;
  timestamp: string;
  status: "CheckIn" | "CheckOut";
  deviceId: string;
}

interface StaffOption {
  id: string;
  fullname: string;
  employeeNo: string;
}

type Mode = "day" | "month" | "year" | "range" | "all";

const MODES: { value: Mode; label: string }[] = [
  { value: "day", label: "Date" },
  { value: "month", label: "Monthly" },
  { value: "year", label: "Yearly" },
  { value: "range", label: "Custom Range" },
  { value: "all", label: "All" },
];

const PAGE_SIZES = [10, 25, 50, 100];

const tabClass = (active: boolean) =>
  active
    ? "rounded-md bg-black px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-black"
    : "rounded-md border border-black/[.12] px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.16] dark:text-zinc-300 dark:hover:bg-white/[.06]";

const selectClass =
  "rounded-md border border-black/[.12] bg-white px-2 py-1.5 text-sm text-black focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50";

const pageButtonClass =
  "rounded-md border border-black/[.12] px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-black/[.04] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:border-white/[.16] dark:text-zinc-300 dark:hover:bg-white/[.06]";

export function AttendanceExplorer() {
  const [mode, setMode] = useState<Mode>("day");
  const [dayBs, setDayBs] = useState<BsDate>(todayBs());
  const [monthBs, setMonthBs] = useState<BsDate>(todayBs());
  const [yearBs, setYearBs] = useState<BsDate>(todayBs());
  const [rangeFrom, setRangeFrom] = useState<BsDate>(todayBs());
  const [rangeTo, setRangeTo] = useState<BsDate>(todayBs());

  const [employeeNo, setEmployeeNo] = useState<string>("");
  const [staffList, setStaffList] = useState<StaffOption[]>([]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [rows, setRows] = useState<AttendanceRow[]>([]);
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
    if (mode === "year") {
      const lastDay = daysInBsMonth(yearBs.year, 11);
      return {
        from: bsToIsoDay({ year: yearBs.year, month: 0, day: 1 }),
        to: bsToIsoDay({ year: yearBs.year, month: 11, day: lastDay }),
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
  }, [mode, dayBs, monthBs, yearBs, rangeFrom, rangeTo]);

  // Reset to page 1 whenever a filter changes, following React's "adjust
  // state during render" pattern instead of a dedicated effect.
  const filterKey = `${range.from ?? ""}|${range.to ?? ""}|${employeeNo}|${pageSize}`;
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
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));

    Promise.resolve()
      .then(() => {
        setLoading(true);
        setError(null);
      })
      .then(() =>
        fetch(`/api/attendance?${params.toString()}`, { signal: controller.signal })
      )
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load attendance");
        return res.json();
      })
      .then((body) => {
        setRows(body.data ?? []);
        setTotal(body.total ?? 0);
        setTotalPages(body.totalPages ?? 1);
      })
      .catch((err) => {
        if (err.name !== "AbortError") setError("Could not load attendance logs.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [range.from, range.to, employeeNo, page, pageSize]);

  const rangeStart = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, total);

  return (
    <div className="flex flex-col gap-5">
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
        {mode === "year" && (
          <NepaliDatePicker value={yearBs} onChange={setYearBs} granularity="year" />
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
            Showing all recorded attendance
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          <label className="text-sm text-zinc-500 dark:text-zinc-400" htmlFor="staff-filter">
            Staff
          </label>
          <select
            id="staff-filter"
            className={selectClass}
            value={employeeNo}
            onChange={(e) => setEmployeeNo(e.target.value)}
          >
            <option value="">All staff</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.employeeNo}>
                {s.fullname}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between text-sm text-zinc-500 dark:text-zinc-400">
        <span>
          {loading
            ? "Loading…"
            : total === 0
              ? "No records"
              : `Showing ${rangeStart}–${rangeEnd} of ${total}`}
        </span>
        <div className="flex items-center gap-2">
          <label htmlFor="page-size">Rows per page</label>
          <select
            id="page-size"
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
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Name</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">
                Staff ID
              </th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Status</th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">
                Date (BS)
              </th>
              <th className="px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400">Time</th>
            </tr>
          </thead>
          <tbody>
            {!loading && rows.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400"
                >
                  No attendance logs for this filter.
                </td>
              </tr>
            )}
            {rows.map((log) => (
              <tr
                key={log.id}
                className="border-t border-black/[.08] dark:border-white/[.145]"
              >
                <td className="px-4 py-2 text-black dark:text-zinc-50">
                  {log.fullname ?? (
                    <span className="text-zinc-400 dark:text-zinc-500">Not in staff list</span>
                  )}
                </td>
                <td className="px-4 py-2 font-mono text-zinc-600 dark:text-zinc-400">{log.employeeNo}</td>
                <td className="px-4 py-2">
                  <span
                    className={
                      log.status === "CheckIn"
                        ? "text-green-600 dark:text-green-400"
                        : "text-amber-600 dark:text-amber-400"
                    }
                  >
                    {log.status}
                  </span>
                </td>
                <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">
                  {formatBs(timestampToBs(log.timestamp))}
                </td>
                <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">
                  {formatUtcTime(log.timestamp)}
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
