"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { NepaliDatePicker } from "@/components/NepaliDatePicker";
import { Combobox } from "@/components/Combobox";
import {
  type BsDate,
  bsToIsoDay,
  daysInBsMonth,
  formatBs,
  formatUtcTime,
  timestampToBs,
  todayBs,
} from "@/lib/nepaliDate";
import { format } from "date-fns";

interface Department {
  id: string;
  name: string;
  code: string;
}

interface StaffOption {
  id: string;
  fullname: string;
  employeeNo: string;
}

interface ReportLog {
  id: string;
  employeeNo: string;
  fullname: string;
  /** False when no staff record carries this employee number. */
  linked: boolean;
  department: { name: string; code: string } | null;
  timestamp: string;
  status: "CheckIn" | "CheckOut";
  deviceId: string;
}

interface CalendarPerson {
  employeeNo: string;
  fullname: string;
  linked: boolean;
  department: { name: string; code: string } | null;
  checkIns: string[];
  checkOuts: string[];
  firstCheckIn: string | null;
  lastCheckOut: string | null;
  hours: number;
  /** A check-in with no check-out. Left unpaired rather than guessed at. */
  incomplete: boolean;
}

interface CalendarDay {
  date: string;
  people: CalendarPerson[];
}

interface SummaryRow {
  employeeNo: string;
  fullname: string;
  linked: boolean;
  department: { name: string; code: string } | null;
  totalDaysPresent: number;
  incompleteDays: number;
  totalCheckIns: number;
  totalCheckOuts: number;
  totalMinutes: number;
  totalHours: number;
  avgHoursPerDay: number;
}

type ReportType = "summary" | "daily" | "calendar";
type Mode = "day" | "month" | "year" | "range" | "all";

const MODES: { value: Mode; label: string }[] = [
  { value: "day", label: "Date" },
  { value: "month", label: "Monthly" },
  { value: "year", label: "Yearly" },
  { value: "range", label: "Custom Range" },
  { value: "all", label: "All" },
];

const REPORT_TYPES: { value: ReportType; label: string }[] = [
  { value: "summary", label: "Summary" },
  { value: "daily", label: "Daily Logs" },
  { value: "calendar", label: "Calendar View" },
];

const PAGE_SIZES = [10, 25, 50, 100];

const tabClass = (active: boolean) =>
  active
    ? "rounded-md bg-black px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-black"
    : "rounded-md border border-black/[.12] px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.16] dark:text-zinc-300 dark:hover:bg-white/[.06]";

const inputClass =
  "rounded-md border border-black/[.12] bg-white px-3 py-2 text-sm text-black focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50";

const buttonClass =
  "rounded-md bg-black px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-zinc-200";

const ghostButtonClass =
  "rounded-md border border-black/[.12] px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-black/[.04] disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/[.16] dark:text-zinc-300 dark:hover:bg-white/[.06]";

interface PaginatedResponse<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function ReportsManager() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [reportType, setReportType] = useState<ReportType>("summary");
  const [mode, setMode] = useState<Mode>("month");
  const [dayBs, setDayBs] = useState<BsDate>(todayBs());
  const [monthBs, setMonthBs] = useState<BsDate>(todayBs());
  const [yearBs, setYearBs] = useState<BsDate>(todayBs());
  const [rangeFrom, setRangeFrom] = useState<BsDate>(todayBs());
  const [rangeTo, setRangeTo] = useState<BsDate>(todayBs());

  const [staffId, setStaffId] = useState<string>("");
  const [departmentId, setDepartmentId] = useState<string>("");
  const [staffList, setStaffList] = useState<StaffOption[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");

  const [summaryData, setSummaryData] = useState<SummaryRow[]>([]);
  const [dailyLogs, setDailyLogs] = useState<ReportLog[]>([]);
  const [calendarData, setCalendarData] = useState<CalendarDay[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const pageParam = Number(searchParams.get("page")) || 1;
  const pageSizeParam = Number(searchParams.get("pageSize")) || 25;
  const reportTypeParam = searchParams.get("type") as ReportType || "summary";
  const modeParam = searchParams.get("mode") as Mode || "month";
  const fromParam = searchParams.get("from") || "";
  const toParam = searchParams.get("to") || "";
  const staffIdParam = searchParams.get("employeeNo") || "";
  const departmentIdParam = searchParams.get("departmentId") || "";
  const searchParam = searchParams.get("search") || "";

  useEffect(() => {
    setPage(pageParam);
    setPageSize(pageSizeParam);
    setReportType(reportTypeParam);
    setMode(modeParam);
    setSearch(searchParam);
    setStaffId(staffIdParam);
    setDepartmentId(departmentIdParam);
  }, [pageParam, pageSizeParam, reportTypeParam, modeParam, searchParam, staffIdParam, departmentIdParam]);

  useEffect(() => {
    if (fromParam) {
      const [y, m, d] = fromParam.split("-").map(Number);
      setRangeFrom({ year: y, month: m - 1, day: d });
    }
    if (toParam) {
      const [y, m, d] = toParam.split("-").map(Number);
      setRangeTo({ year: y, month: m - 1, day: d });
    }
  }, [fromParam, toParam]);

  const updateUrlParams = useCallback(
    (params: Record<string, string | number | null>) => {
      const newParams = new URLSearchParams(searchParams.toString());
      Object.entries(params).forEach(([key, value]) => {
        if (value === null || value === "") {
          newParams.delete(key);
        } else {
          newParams.set(key, String(value));
        }
      });
      router.push(`${pathname}?${newParams.toString()}`, { scroll: false });
    },
    [router, pathname, searchParams]
  );

  const loadStaff = useCallback(async () => {
    try {
      const res = await fetch("/api/staff?pageSize=500");
      if (!res.ok) throw new Error("Failed to load staff");
      const body = await res.json();
      setStaffList(body.data ?? []);
    } catch {
      // staff filter simply stays unavailable
    }
  }, []);

  const loadDepartments = useCallback(async () => {
    try {
      const res = await fetch("/api/departments?pageSize=500");
      if (!res.ok) throw new Error("Failed to load departments");
      const body = await res.json();
      setDepartments(body.data ?? []);
    } catch {
      // departments filter simply stays unavailable
    }
  }, []);

  useEffect(() => {
    loadStaff();
    loadDepartments();
  }, [loadStaff, loadDepartments]);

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

  const fetchReport = useCallback(async () => {
    const controller = new AbortController();

    const params = new URLSearchParams();
    params.set("type", reportType);
    if (range.from) params.set("from", range.from);
    if (range.to) params.set("to", range.to);
    if (staffId) params.set("employeeNo", staffId);
    if (departmentId) params.set("departmentId", departmentId);
    if (search) params.set("search", search);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/reports?${params.toString()}`, { signal: controller.signal });
      if (!res.ok) throw new Error("Failed to load report");
      const body: PaginatedResponse<any> = await res.json();

      if (reportType === "summary") {
        setSummaryData(body.data ?? []);
        setTotal(body.total ?? 0);
        setTotalPages(body.totalPages ?? 1);
      } else if (reportType === "daily") {
        setDailyLogs(body.data ?? []);
        setTotal(body.total ?? 0);
        setTotalPages(body.totalPages ?? 1);
      } else if (reportType === "calendar") {
        setCalendarData(body.data ?? []);
        setTotal(body.total ?? 0);
        setTotalPages(body.totalPages ?? 1);
      }
    } catch (err) {
      if (err instanceof Error && err.name !== "AbortError") setError("Could not load report.");
    } finally {
      setLoading(false);
    }

    return () => controller.abort();
  }, [reportType, range.from, range.to, staffId, departmentId, search, page, pageSize]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    updateUrlParams({ page: newPage });
  };

  const handlePageSizeChange = (newSize: number) => {
    setPageSize(newSize);
    setPage(1);
    updateUrlParams({ pageSize: newSize, page: 1 });
  };

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setPage(1);
    updateUrlParams({ search: value || null, page: 1 });
  };

  const handleReportTypeChange = (type: ReportType) => {
    setReportType(type);
    setPage(1);
    updateUrlParams({ type, page: 1 });
  };

  const handleModeChange = (newMode: Mode) => {
    setMode(newMode);
    setPage(1);
    updateUrlParams({ mode: newMode, page: 1 });
  };

  const handleDateChange = (from: BsDate | null, to: BsDate | null) => {
    if (from) {
      const iso = bsToIsoDay(from);
      setRangeFrom(from);
      updateUrlParams({ from: iso });
    }
    if (to) {
      const iso = bsToIsoDay(to);
      setRangeTo(to);
      updateUrlParams({ to: iso });
    }
    setPage(1);
    updateUrlParams({ page: 1 });
  };

  const handleStaffChange = (value: string) => {
    setStaffId(value);
    setPage(1);
    updateUrlParams({ employeeNo: value || null, page: 1 });
  };

  const handleDepartmentChange = (value: string) => {
    setDepartmentId(value);
    setPage(1);
    updateUrlParams({ departmentId: value || null, page: 1 });
  };

  const getStatusColor = (status: string) =>
    status === "CheckIn" ? "text-green-600 dark:text-green-400" : "text-amber-600 dark:text-amber-400";

  const staffOptions = useMemo(
    () => [
      { value: "", label: "All staff", description: "" },
      ...staffList.map((s) => ({
        value: s.employeeNo,
        label: s.fullname,
        description: `Employee no. ${s.employeeNo}`,
      })),
    ],
    [staffList]
  );

  const departmentOptions = useMemo(
    () => [
      { value: "", label: "All departments", description: "" },
      ...departments.map((d) => ({
        value: d.id,
        label: d.name,
        description: `Code: ${d.code}`,
      })),
    ],
    [departments]
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-2">
        {REPORT_TYPES.map((m) => (
          <button
            key={m.value}
            type="button"
            className={tabClass(reportType === m.value)}
            onClick={() => handleReportTypeChange(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-black/[.08] bg-white p-4 dark:border-white/[.145] dark:bg-zinc-950">
        {mode === "day" && (
          <NepaliDatePicker value={dayBs} onChange={(v) => handleDateChange(v, null)} granularity="day" />
        )}
        {mode === "month" && (
          <NepaliDatePicker value={monthBs} onChange={(v) => handleDateChange(v, null)} granularity="month" />
        )}
        {mode === "year" && (
          <NepaliDatePicker value={yearBs} onChange={(v) => handleDateChange(v, null)} granularity="year" />
        )}
        {mode === "range" && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-zinc-500 dark:text-zinc-400">From</span>
            <NepaliDatePicker value={rangeFrom} onChange={(v) => handleDateChange(v, rangeTo)} granularity="day" />
            <span className="text-sm text-zinc-500 dark:text-zinc-400">To</span>
            <NepaliDatePicker value={rangeTo} onChange={(v) => handleDateChange(rangeFrom, v)} granularity="day" />
          </div>
        )}
        {mode === "all" && (
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            Showing all recorded attendance
          </span>
        )}

        <div className="flex-1 min-w-[200px]">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Search</label>
          <input
            type="text"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search name, ID, department..."
            className={inputClass}
          />
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Staff</label>
          <Combobox
            options={staffOptions}
            value={staffId}
            onChange={handleStaffChange}
            placeholder="All staff"
            searchable
            className="w-48"
          />
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Department</label>
          <Combobox
            options={departmentOptions}
            value={departmentId}
            onChange={handleDepartmentChange}
            placeholder="All departments"
            searchable
            className="w-48"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              className={tabClass(mode === m.value)}
              onClick={() => handleModeChange(m.value)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      {reportType === "summary" && (
        <div className="overflow-x-auto rounded-lg border border-black/[.08] dark:border-white/[.145]">
          <table className="w-full text-left text-sm">
            <thead className="bg-black/[.03] dark:bg-white/[.06]">
              <tr>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Name</th>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Employee no.</th>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Department</th>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Days Present</th>
                <th
                  className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400"
                  title="Days with a check-in but no check-out. They contribute no hours — the missing end time is reported rather than guessed at."
                >
                  Incomplete
                </th>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Check-ins</th>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Check-outs</th>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Total Hours</th>
                <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Avg Hours/Day</th>
              </tr>
            </thead>
            <tbody>
              {!loading && summaryData.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                    No data for this filter.
                  </td>
                </tr>
              )}
              {summaryData.map((row) => (
                <tr key={row.employeeNo} className="border-t border-black/[.08] dark:border-white/[.145]">
                  <td className="px-4 py-3 text-black dark:text-zinc-50 font-medium">
                    {row.fullname}
                    {!row.linked && (
                      <span
                        className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-normal text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                        title="Punches exist for this employee number, but no staff record here names them."
                      >
                        unlinked
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 font-mono">{row.employeeNo}</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {row.department ? `${row.department.name} (${row.department.code})` : "-"}
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{row.totalDaysPresent}</td>
                  <td className="px-4 py-3">
                    {row.incompleteDays > 0 ? (
                      <span className="text-amber-700 dark:text-amber-300">{row.incompleteDays}</span>
                    ) : (
                      <span className="text-zinc-400 dark:text-zinc-600">0</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{row.totalCheckIns}</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{row.totalCheckOuts}</td>
                  <td className="px-4 py-3 text-black dark:text-zinc-50 font-medium">{row.totalHours}h</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{row.avgHoursPerDay}h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reportType === "daily" && (
        <>
          <div className="flex items-center justify-between text-sm text-zinc-500 dark:text-zinc-400">
            <span>
              {loading
                ? "Loading…"
                : total === 0
                ? "No records"
                : `Showing ${total === 0 ? 0 : (page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
            </span>
            <div className="flex items-center gap-2">
              <label className="text-xs text-zinc-500 dark:text-zinc-400">Rows per page</label>
              <Combobox
                options={PAGE_SIZES.map((s) => ({ value: String(s), label: String(s) }))}
                value={String(pageSize)}
                onChange={(v) => handlePageSizeChange(Number(v))}
                searchable={false}
                clearable={false}
                className="w-24"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-black/[.08] dark:border-white/[.145]">
            <table className="w-full text-left text-sm">
              <thead className="bg-black/[.03] dark:bg-white/[.06]">
                <tr>
                  <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Name</th>
                  <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Employee no.</th>
                  <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Department</th>
                  <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Status</th>
                  <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Date (BS)</th>
                  <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Time</th>
                </tr>
              </thead>
              <tbody>
                {!loading && dailyLogs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                      No attendance logs for this filter.
                    </td>
                  </tr>
                )}
                {dailyLogs.map((log) => (
                  <tr key={log.id} className="border-t border-black/[.08] dark:border-white/[.145]">
                    <td className="px-4 py-3 text-black dark:text-zinc-50">{log.fullname}</td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 font-mono">{log.employeeNo}</td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {log.department ? `${log.department.name} (${log.department.code})` : "-"}
                    </td>
                    <td className="px-4 py-3">
                      <span className={getStatusColor(log.status)}>{log.status}</span>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {formatBs(timestampToBs(log.timestamp))}
                    </td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {formatUtcTime(log.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                className={ghostButtonClass}
                disabled={page <= 1}
                onClick={() => handlePageChange(page - 1)}
              >
                Previous
              </button>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                className={ghostButtonClass}
                disabled={page >= totalPages}
                onClick={() => handlePageChange(page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}

      {reportType === "calendar" && (
        <div className="space-y-4">
          {!loading && calendarData.length === 0 && (
            <p className="text-center text-zinc-500 dark:text-zinc-400 py-8">
              No attendance data for this filter.
            </p>
          )}
          {calendarData.map((day) => (
            <div
              key={day.date}
              className="rounded-lg border border-black/[.08] bg-white dark:border-white/[.145] dark:bg-zinc-950"
            >
              <div className="px-4 py-3 border-b border-black/[.08] dark:border-white/[.145] bg-black/[.03] dark:bg-white/[.06]">
                <h3 className="text-lg font-semibold text-black dark:text-zinc-50">
                  {format(new Date(day.date), "EEEE, MMMM d, yyyy")}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-black/[.03] dark:bg-white/[.06]">
                    <tr>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Name</th>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Employee no.</th>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Department</th>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">First Check-in</th>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Last Check-out</th>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Check-ins</th>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Check-outs</th>
                      <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Work Hours</th>
                    </tr>
                  </thead>
                  <tbody>
                    {day.people.map((user) => (
                      <tr key={user.employeeNo} className="border-t border-black/[.08] dark:border-white/[.145]">
                        <td className="px-4 py-3 font-medium text-black dark:text-zinc-50">
                          {user.fullname}
                          {!user.linked && (
                            <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-300">
                              unlinked
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 font-mono">{user.employeeNo}</td>
                        <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                          {user.department ? `${user.department.name} (${user.department.code})` : "-"}
                        </td>
                        <td className="px-4 py-3 text-green-600 dark:text-green-400 font-mono text-sm">
                          {user.firstCheckIn ? formatUtcTime(user.firstCheckIn) : "-"}
                        </td>
                        <td className="px-4 py-3 text-amber-600 dark:text-amber-400 font-mono text-sm">
                          {user.lastCheckOut ? formatUtcTime(user.lastCheckOut) : "-"}
                        </td>
                        <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                          {user.checkIns.map((t) => formatUtcTime(t)).join(", ") || "-"}
                        </td>
                        <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                          {user.checkOuts.map((t) => formatUtcTime(t)).join(", ") || "-"}
                        </td>
                        <td className="px-4 py-3 font-medium text-black dark:text-zinc-50">
                          {user.incomplete ? (
                            <span
                              className="text-amber-700 dark:text-amber-300"
                              title="Check-in with no check-out. No duration is invented for it."
                            >
                              incomplete
                            </span>
                          ) : (
                            `${user.hours.toFixed(2)}h`
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                className={ghostButtonClass}
                disabled={page <= 1}
                onClick={() => handlePageChange(page - 1)}
              >
                Previous
              </button>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                className={ghostButtonClass}
                disabled={page >= totalPages}
                onClick={() => handlePageChange(page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}