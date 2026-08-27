"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { Modal, ConfirmModal } from "@/components/Modal";
import { Combobox } from "@/components/Combobox";

interface Department {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}

interface AttendanceRule {
  id: string;
  department: { id: string; name: string; code: string; isActive: boolean } | null;
  checkInEarlyMinutes: number;
  checkInLateMinutes: number;
  checkOutEarlyMinutes: number;
  checkOutLateMinutes: number;
  gracePeriodMinutes: number;
  workHoursPerDay: number;
  workDays: number[];
  shiftStartTime: string;
  shiftEndTime: string;
  isActive: boolean;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  createdAt: string;
  updatedAt: string;
}

interface PaginatedResponse<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const inputClass =
  "rounded-md border border-black/[.12] bg-white px-3 py-2 text-sm text-black focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50";

const buttonClass =
  "rounded-md bg-black px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-zinc-200";

const ghostButtonClass =
  "rounded-md border border-black/[.12] px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-black/[.04] disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/[.16] dark:text-zinc-300 dark:hover:bg-white/[.06]";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function AttendanceRulesManager() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [rules, setRules] = useState<AttendanceRule[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [isActiveFilter, setIsActiveFilter] = useState("");

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AttendanceRule | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<AttendanceRule | null>(null);

  const [formData, setFormData] = useState({
    department: "",
    checkInEarlyMinutes: 0,
    checkInLateMinutes: 0,
    checkOutEarlyMinutes: 0,
    checkOutLateMinutes: 0,
    gracePeriodMinutes: 0,
    workHoursPerDay: 8,
    workDays: [1, 2, 3, 4, 5] as number[],
    shiftStartTime: "09:00",
    shiftEndTime: "17:00",
    isActive: true,
    effectiveFrom: "",
    effectiveTo: "",
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [formSubmitting, setFormSubmitting] = useState(false);

  const pageParam = Number(searchParams.get("page")) || 1;
  const pageSizeParam = Number(searchParams.get("pageSize")) || 25;
  const searchParam = searchParams.get("search") || "";
  const departmentParam = searchParams.get("departmentId") || "";
  const isActiveParam = searchParams.get("isActive") || "";

  useEffect(() => {
    setPage(pageParam);
    setPageSize(pageSizeParam);
    setSearch(searchParam);
    setDepartmentFilter(departmentParam);
    setIsActiveFilter(isActiveParam);
  }, [pageParam, pageSizeParam, searchParam, departmentParam, isActiveParam]);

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

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (search) params.set("search", search);
      if (departmentFilter) params.set("departmentId", departmentFilter);
      if (isActiveFilter) params.set("isActive", isActiveFilter);

      const res = await fetch(`/api/attendance-rules?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load attendance rules");
      const body: PaginatedResponse<AttendanceRule> = await res.json();
      setRules(body.data ?? []);
    } catch {
      setError("Could not load attendance rules.");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search, departmentFilter, isActiveFilter]);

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
    loadRules();
    loadDepartments();
  }, [loadRules, loadDepartments]);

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

  const handleFilterChange = (key: string, value: string) => {
    setPage(1);
    if (key === "department") {
      setDepartmentFilter(value);
      updateUrlParams({ departmentId: value || null, page: 1 });
    } else if (key === "isActive") {
      setIsActiveFilter(value);
      updateUrlParams({ isActive: value || null, page: 1 });
    }
  };

  const toggleWorkDay = (day: number, days: number[]) => {
    return days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort();
  };

  const openAddModal = () => {
    setFormData({
      department: "",
      checkInEarlyMinutes: 0,
      checkInLateMinutes: 0,
      checkOutEarlyMinutes: 0,
      checkOutLateMinutes: 0,
      gracePeriodMinutes: 0,
      workHoursPerDay: 8,
      workDays: [1, 2, 3, 4, 5],
      shiftStartTime: "09:00",
      shiftEndTime: "17:00",
      isActive: true,
      effectiveFrom: "",
      effectiveTo: "",
    });
    setFormError(null);
    setIsAddModalOpen(true);
  };

  const openEditModal = (rule: AttendanceRule) => {
    setEditingRule(rule);
    setFormData({
      department: rule.department?.id || "",
      checkInEarlyMinutes: rule.checkInEarlyMinutes,
      checkInLateMinutes: rule.checkInLateMinutes,
      checkOutEarlyMinutes: rule.checkOutEarlyMinutes,
      checkOutLateMinutes: rule.checkOutLateMinutes,
      gracePeriodMinutes: rule.gracePeriodMinutes,
      workHoursPerDay: rule.workHoursPerDay,
      workDays: rule.workDays,
      shiftStartTime: rule.shiftStartTime,
      shiftEndTime: rule.shiftEndTime,
      isActive: rule.isActive,
      effectiveFrom: rule.effectiveFrom ? rule.effectiveFrom.split("T")[0] : "",
      effectiveTo: rule.effectiveTo ? rule.effectiveTo.split("T")[0] : "",
    });
    setFormError(null);
  };

  const closeModals = () => {
    setIsAddModalOpen(false);
    setEditingRule(null);
    setFormError(null);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const { department, effectiveFrom, effectiveTo, ...rest } = formData;
    if (!department) {
      setFormError("Department is required.");
      return;
    }

    setFormSubmitting(true);
    try {
      const url = editingRule ? `/api/attendance-rules/${editingRule.id}` : "/api/attendance-rules";
      const method = editingRule ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          department,
          effectiveFrom: effectiveFrom ? new Date(effectiveFrom).toISOString() : null,
          effectiveTo: effectiveTo ? new Date(effectiveTo).toISOString() : null,
          ...rest,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed to save attendance rule");
      closeModals();
      loadRules();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save attendance rule");
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    setError(null);
    try {
      const res = await fetch(`/api/attendance-rules/${deleteConfirm.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete attendance rule");
      setDeleteConfirm(null);
      loadRules();
    } catch {
      setError("Could not delete attendance rule. Try again.");
    }
  };

  const departmentOptions = useMemo(
    () => [
      { value: "", label: "Select department", description: "" },
      ...departments.filter((d) => d.isActive).map((d) => ({
        value: d.id,
        label: d.name,
        description: `Code: ${d.code}`,
      })),
    ],
    [departments]
  );

  const renderWorkDays = (days: number[]) => {
    return days.map((d) => DAY_NAMES[d]).join(", ") || "None";
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div className="rounded-lg border border-black/[.08] bg-white p-4 text-sm text-zinc-600 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-400">
          Configure attendance rules per department. Set check-in/check-out thresholds, grace periods, work hours, and work days.
          Rules are used for attendance validation and reporting.
        </div>
        <button type="button" className={buttonClass} onClick={openAddModal}>
          Add Rule
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-black/[.08] bg-white p-4 dark:border-white/[.145] dark:bg-zinc-950">
        <div className="flex-1 min-w-[250px]">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Search</label>
          <input
            type="text"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search department name, code..."
            className={inputClass}
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Department</label>
          <Combobox
            options={departmentOptions}
            value={departmentFilter}
            onChange={(v) => handleFilterChange("department", v)}
            placeholder="All departments"
            searchable
            className="w-56"
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Status</label>
          <Combobox
            options={[
              { value: "", label: "All" },
              { value: "true", label: "Active" },
              { value: "false", label: "Inactive" },
            ]}
            value={isActiveFilter}
            onChange={(v) => handleFilterChange("isActive", v)}
            searchable={false}
            clearable={false}
            className="w-36"
          />
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Rows</label>
          <Combobox
            options={[
              { value: "10", label: "10" },
              { value: "25", label: "25" },
              { value: "50", label: "50" },
              { value: "100", label: "100" },
            ]}
            value={String(pageSize)}
            onChange={(v) => handlePageSizeChange(Number(v))}
            searchable={false}
            clearable={false}
            className="w-24"
          />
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
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Department</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Shift</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Work Hrs</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Grace</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Early In</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Late In</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Early Out</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Late Out</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Work Days</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Period</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Status</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={12} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && rules.length === 0 && (
              <tr>
                <td colSpan={12} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                  No attendance rules configured yet.
                </td>
              </tr>
            )}
            {rules.map((rule) => (
              <tr key={rule.id} className="border-t border-black/[.08] dark:border-white/[.145]">
                <td className="px-4 py-3 text-black dark:text-zinc-50 font-medium">
                  {rule.department ? `${rule.department.name} (${rule.department.code})` : "Unknown"}
                </td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 font-mono text-xs">
                  {rule.shiftStartTime || "-"} - {rule.shiftEndTime || "-"}
                </td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{rule.workHoursPerDay}h</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{rule.gracePeriodMinutes}min</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{rule.checkInEarlyMinutes}min</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{rule.checkInLateMinutes}min</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{rule.checkOutEarlyMinutes}min</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{rule.checkOutLateMinutes}min</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{renderWorkDays(rule.workDays)}</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 text-xs">
                  {rule.effectiveFrom ? rule.effectiveFrom.split("T")[0] : "—"} to {rule.effectiveTo ? rule.effectiveTo.split("T")[0] : "—"}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={
                      rule.isActive
                        ? "inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900 dark:text-green-200"
                        : "inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-800 dark:bg-gray-800 dark:text-gray-200"
                    }
                  >
                    {rule.isActive ? "Active" : "Inactive"}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className={ghostButtonClass}
                      onClick={() => openEditModal(rule)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-700 dark:text-red-300 dark:hover:bg-red-950"
                      onClick={() => setDeleteConfirm(rule)}
                    >
                      Remove
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!loading && rules.length > 0 && (
        <div className="flex items-center justify-between">
          <div className="text-sm text-zinc-500 dark:text-zinc-400">
            Page {page}
          </div>
          <div className="flex items-center gap-2">
            <button
              className={ghostButtonClass}
              disabled={page <= 1}
              onClick={() => handlePageChange(page - 1)}
            >
              Previous
            </button>
            <span className="text-sm text-zinc-500 dark:text-zinc-400">Page {page}</span>
            <button
              className={ghostButtonClass}
              disabled={page >= Math.ceil(rules.length / pageSize)}
              onClick={() => handlePageChange(page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}

      <Modal isOpen={isAddModalOpen} onClose={closeModals} title="Add Attendance Rule" size="xl">
        <form onSubmit={handleFormSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Department *</label>
            <Combobox
              options={departmentOptions}
              value={formData.department}
              onChange={(v) => setFormData({ ...formData, department: v })}
              placeholder="Select department"
              searchable
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Shift Start</label>
              <input
                type="time"
                value={formData.shiftStartTime}
                onChange={(e) => setFormData({ ...formData, shiftStartTime: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Shift End</label>
              <input
                type="time"
                value={formData.shiftEndTime}
                onChange={(e) => setFormData({ ...formData, shiftEndTime: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Work Hours/Day</label>
              <input
                type="number"
                min="1"
                max="24"
                step="0.5"
                value={formData.workHoursPerDay}
                onChange={(e) => setFormData({ ...formData, workHoursPerDay: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Grace Period (min)</label>
              <input
                type="number"
                min="0"
                max="120"
                value={formData.gracePeriodMinutes}
                onChange={(e) => setFormData({ ...formData, gracePeriodMinutes: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Early Check-in (min)</label>
              <input
                type="number"
                min="0"
                max="120"
                value={formData.checkInEarlyMinutes}
                onChange={(e) => setFormData({ ...formData, checkInEarlyMinutes: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Late Check-in (min)</label>
              <input
                type="number"
                min="0"
                max="120"
                value={formData.checkInLateMinutes}
                onChange={(e) => setFormData({ ...formData, checkInLateMinutes: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Early Check-out (min)</label>
              <input
                type="number"
                min="0"
                max="120"
                value={formData.checkOutEarlyMinutes}
                onChange={(e) => setFormData({ ...formData, checkOutEarlyMinutes: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Late Check-out (min)</label>
              <input
                type="number"
                min="0"
                max="120"
                value={formData.checkOutLateMinutes}
                onChange={(e) => setFormData({ ...formData, checkOutLateMinutes: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Work Days</label>
            <div className="flex flex-wrap gap-2">
              {DAY_NAMES.map((day, idx) => (
                <label key={idx} className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.workDays.includes(idx)}
                    onChange={() => setFormData({ ...formData, workDays: toggleWorkDay(idx, formData.workDays) })}
                    className="rounded border-black/[.12] dark:border-white/[.16]"
                  />
                  <span className="text-sm text-zinc-600 dark:text-zinc-400">{day}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Effective From</label>
              <input
                type="date"
                value={formData.effectiveFrom}
                onChange={(e) => setFormData({ ...formData, effectiveFrom: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Effective To</label>
              <input
                type="date"
                value={formData.effectiveTo}
                onChange={(e) => setFormData({ ...formData, effectiveTo: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Status</label>
              <Combobox
                options={[
                  { value: "true", label: "Active" },
                  { value: "false", label: "Inactive" },
                ]}
                value={String(formData.isActive)}
                onChange={(v) => setFormData({ ...formData, isActive: v === "true" })}
                searchable={false}
                clearable={false}
              />
            </div>
          </div>
          {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className={ghostButtonClass} onClick={closeModals}>
              Cancel
            </button>
            <button type="submit" className={buttonClass} disabled={formSubmitting}>
              {formSubmitting ? "Saving…" : editingRule ? "Update" : "Create"}
            </button>
          </div>
        </form>
      </Modal>

      {editingRule && (
        <Modal isOpen={true} onClose={closeModals} title="Edit Attendance Rule" size="xl">
          <form onSubmit={handleFormSubmit} className="space-y-4">
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Department *</label>
              <Combobox
                options={departmentOptions}
                value={formData.department}
                onChange={(v) => setFormData({ ...formData, department: v })}
                placeholder="Select department"
                searchable
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Shift Start</label>
                <input
                  type="time"
                  value={formData.shiftStartTime}
                  onChange={(e) => setFormData({ ...formData, shiftStartTime: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Shift End</label>
                <input
                  type="time"
                  value={formData.shiftEndTime}
                  onChange={(e) => setFormData({ ...formData, shiftEndTime: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Work Hours/Day</label>
                <input
                  type="number"
                  min="1"
                  max="24"
                  step="0.5"
                  value={formData.workHoursPerDay}
                  onChange={(e) => setFormData({ ...formData, workHoursPerDay: Number(e.target.value) })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Grace Period (min)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  value={formData.gracePeriodMinutes}
                  onChange={(e) => setFormData({ ...formData, gracePeriodMinutes: Number(e.target.value) })}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Early Check-in (min)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  value={formData.checkInEarlyMinutes}
                  onChange={(e) => setFormData({ ...formData, checkInEarlyMinutes: Number(e.target.value) })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Late Check-in (min)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  value={formData.checkInLateMinutes}
                  onChange={(e) => setFormData({ ...formData, checkInLateMinutes: Number(e.target.value) })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Early Check-out (min)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  value={formData.checkOutEarlyMinutes}
                  onChange={(e) => setFormData({ ...formData, checkOutEarlyMinutes: Number(e.target.value) })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Late Check-out (min)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  value={formData.checkOutLateMinutes}
                  onChange={(e) => setFormData({ ...formData, checkOutLateMinutes: Number(e.target.value) })}
                  className={inputClass}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Work Days</label>
              <div className="flex flex-wrap gap-2">
                {DAY_NAMES.map((day, idx) => (
                  <label key={idx} className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.workDays.includes(idx)}
                      onChange={() => setFormData({ ...formData, workDays: toggleWorkDay(idx, formData.workDays) })}
                      className="rounded border-black/[.12] dark:border-white/[.16]"
                    />
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">{day}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Effective From</label>
                <input
                  type="date"
                  value={formData.effectiveFrom}
                  onChange={(e) => setFormData({ ...formData, effectiveFrom: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Effective To</label>
                <input
                  type="date"
                  value={formData.effectiveTo}
                  onChange={(e) => setFormData({ ...formData, effectiveTo: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Status</label>
                <Combobox
                  options={[
                    { value: "true", label: "Active" },
                    { value: "false", label: "Inactive" },
                  ]}
                  value={String(formData.isActive)}
                  onChange={(v) => setFormData({ ...formData, isActive: v === "true" })}
                  searchable={false}
                  clearable={false}
                />
              </div>
            </div>
            {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className={ghostButtonClass} onClick={closeModals}>
                Cancel
              </button>
              <button type="submit" className={buttonClass} disabled={formSubmitting}>
                {formSubmitting ? "Saving…" : "Update"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <ConfirmModal
        isOpen={!!deleteConfirm}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={handleDelete}
        title="Delete Attendance Rule"
        message={`Delete attendance rule for "${deleteConfirm?.department?.name}"? This cannot be undone.`}
        confirmText="Delete"
        variant="danger"
      />
    </div>
  );
}