"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { Modal, ConfirmModal } from "@/components/Modal";
import { Combobox } from "@/components/Combobox";

interface Department {
  id: string;
  name: string;
  code: string;
  description: string;
  managerId: string | null;
  managerName: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface StaffOption {
  id: string;
  fullname: string;
  employeeNo: string;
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

export function DepartmentManager() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [departments, setDepartments] = useState<Department[]>([]);
  const [staffList, setStaffList] = useState<StaffOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");
  const [isActiveFilter, setIsActiveFilter] = useState<string>("");

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Department | null>(null);

  const [formData, setFormData] = useState({
    name: "",
    code: "",
    description: "",
    managerId: "",
    isActive: true,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [formSubmitting, setFormSubmitting] = useState(false);

  const pageParam = Number(searchParams.get("page")) || 1;
  const pageSizeParam = Number(searchParams.get("pageSize")) || 25;
  const searchParam = searchParams.get("search") || "";
  const isActiveParam = searchParams.get("isActive") || "";

  useEffect(() => {
    setPage(pageParam);
    setPageSize(pageSizeParam);
    setSearch(searchParam);
    setIsActiveFilter(isActiveParam);
  }, [pageParam, pageSizeParam, searchParam, isActiveParam]);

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

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (search) params.set("search", search);
      if (isActiveFilter) params.set("isActive", isActiveFilter);

      const res = await fetch(`/api/departments?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load departments");
      const body: PaginatedResponse<Department> = await res.json();
      setDepartments(body.data ?? []);
    } catch {
      setError("Could not load departments.");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search, isActiveFilter]);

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

  useEffect(() => {
    loadDepartments();
    loadStaff();
  }, [loadDepartments, loadStaff]);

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
    if (key === "isActive") {
      setIsActiveFilter(value);
      updateUrlParams({ isActive: value || null, page: 1 });
    }
  };

  const openAddModal = () => {
    setFormData({ name: "", code: "", description: "", managerId: "", isActive: true });
    setFormError(null);
    setIsAddModalOpen(true);
  };

  const openEditModal = (dept: Department) => {
    setEditingDept(dept);
    setFormData({
      name: dept.name,
      code: dept.code,
      description: dept.description,
      managerId: dept.managerId || "",
      isActive: dept.isActive,
    });
    setFormError(null);
  };

  const closeModals = () => {
    setIsAddModalOpen(false);
    setEditingDept(null);
    setFormError(null);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const { name, code, description, managerId, isActive } = formData;
    if (!name.trim() || !code.trim()) {
      setFormError("Name and code are both required.");
      return;
    }

    setFormSubmitting(true);
    try {
      const url = editingDept ? `/api/departments/${editingDept.id}` : "/api/departments";
      const method = editingDept ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          code: code.trim().toUpperCase(),
          description: description.trim(),
          managerId: managerId || null,
          isActive,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed to save department");
      closeModals();
      loadDepartments();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save department");
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    setError(null);
    try {
      const res = await fetch(`/api/departments/${deleteConfirm.id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error ?? "Failed to delete department");
      }
      setDeleteConfirm(null);
      loadDepartments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete department. Try again.");
    }
  };

  const managerOptions = useMemo(
    () => [
      { value: "", label: "No manager", description: "" },
      ...staffList.map((s) => ({
        value: s.id,
        label: s.fullname,
        description: `Employee no. ${s.employeeNo}`,
      })),
    ],
    [staffList]
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div className="rounded-lg border border-black/[.08] bg-white p-4 text-sm text-zinc-600 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-400">
          Manage departments. Assign a manager from existing staff. Departments with assigned users cannot be deleted.
        </div>
        <button type="button" className={buttonClass} onClick={openAddModal}>
          Add Department
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-black/[.08] bg-white p-4 dark:border-white/[.145] dark:bg-zinc-950">
        <div className="flex-1 min-w-[250px]">
          <label className="text-xs text-zinc-500 dark:text-zinc-400">Search</label>
          <input
            type="text"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search name, code, description..."
            className={inputClass}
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
            className="w-40"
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
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Name</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Code</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Description</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Manager</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Status</th>
              <th className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && departments.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                  No departments found.
                </td>
              </tr>
            )}
            {departments.map((dept) => (
              <tr key={dept.id} className="border-t border-black/[.08] dark:border-white/[.145]">
                <td className="px-4 py-3 text-black dark:text-zinc-50 font-medium">{dept.name}</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 font-mono">{dept.code}</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 max-w-xs truncate">{dept.description || "-"}</td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                  {dept.managerName ? `${dept.managerName} (${dept.managerId})` : "-"}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={
                      dept.isActive
                        ? "inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900 dark:text-green-200"
                        : "inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900 dark:text-red-200"
                    }
                  >
                    {dept.isActive ? "Active" : "Inactive"}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className={ghostButtonClass}
                      onClick={() => openEditModal(dept)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-700 dark:text-red-300 dark:hover:bg-red-950"
                      onClick={() => setDeleteConfirm(dept)}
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

      {!loading && departments.length > 0 && (
        <div className="flex items-center justify-between">
          <div className="text-sm text-zinc-500 dark:text-zinc-400">
            Showing {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, departments.length)} of {departments.length} departments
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
              disabled={page >= Math.ceil(departments.length / pageSize)}
              onClick={() => handlePageChange(page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}

      <Modal isOpen={isAddModalOpen} onClose={closeModals} title="Add Department" size="md">
        <form onSubmit={handleFormSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Name *</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g. Engineering"
                className={inputClass}
                required
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Code *</label>
              <input
                type="text"
                value={formData.code}
                onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                placeholder="e.g. ENG"
                maxLength={10}
                className={inputClass}
                required
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Description</label>
            <input
              type="text"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Optional description"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Manager</label>
            <Combobox
              options={managerOptions}
              value={formData.managerId}
              onChange={(v) => setFormData({ ...formData, managerId: v })}
              placeholder="Select manager"
              searchable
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
          {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className={ghostButtonClass} onClick={closeModals}>
              Cancel
            </button>
            <button type="submit" className={buttonClass} disabled={formSubmitting}>
              {formSubmitting ? "Saving…" : editingDept ? "Update" : "Create"}
            </button>
          </div>
        </form>
      </Modal>

      {editingDept && (
        <Modal isOpen={true} onClose={closeModals} title="Edit Department" size="md">
          <form onSubmit={handleFormSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Name *</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className={inputClass}
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Code *</label>
                <input
                  type="text"
                  value={formData.code}
                  onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                  maxLength={10}
                  className={inputClass}
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Description</label>
              <input
                type="text"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">Manager</label>
              <Combobox
                options={managerOptions}
                value={formData.managerId}
                onChange={(v) => setFormData({ ...formData, managerId: v })}
                placeholder="Select manager"
                searchable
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
        title="Delete Department"
        message={`Delete department "${deleteConfirm?.name}"? This cannot be undone.`}
        confirmText="Delete"
        variant="danger"
      />
    </div>
  );
}