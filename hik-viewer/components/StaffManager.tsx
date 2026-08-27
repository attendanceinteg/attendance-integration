"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Modal } from "@/components/Modal";
import { Combobox } from "@/components/Combobox";
import { CredentialCounts, EnrolmentBadge, type Enrolment } from "@/components/EnrolmentBadge";
import { EnrolmentPanel } from "@/components/EnrolmentPanel";
import {
  buttonClass,
  cardClass,
  dangerButtonClass,
  ghostButtonClass,
  inputClass,
  labelClass,
} from "@/components/ui";

interface Department {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}

interface Person {
  id: string;
  fullname: string;
  employeeNo: string;
  email: string;
  phone: string;
  address: string;
  department: { id: string; name: string; code: string } | null;
  position: string;
  joinDate: string | null;
  isBlacklisted: boolean;
  isActive: boolean;
  blacklistReason: string;
  enrolment: Enrolment;
}

interface Unlinked {
  employeeNo: string;
  name: string | null;
  enrolment: Enrolment;
}

const emptyForm = {
  fullname: "",
  employeeNo: "",
  email: "",
  phone: "",
  address: "",
  department: "",
  position: "",
  joinDate: "",
  isActive: true,
  isBlacklisted: false,
  blacklistReason: "",
};

export function StaffManager() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [people, setPeople] = useState<Person[]>([]);
  const [unlinked, setUnlinked] = useState<Unlinked[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [agentConfigured, setAgentConfigured] = useState(true);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const page = Number(searchParams.get("page")) || 1;
  const pageSize = Number(searchParams.get("pageSize")) || 25;
  const search = searchParams.get("search") || "";
  const departmentFilter = searchParams.get("department") || "";
  const enrolmentFilter = searchParams.get("enrolment") || "";

  const [searchDraft, setSearchDraft] = useState(search);
  const [lastSearch, setLastSearch] = useState(search);
  if (search !== lastSearch) {
    setLastSearch(search);
    setSearchDraft(search);
  }

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Person | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [pushToDevice, setPushToDevice] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [enrolling, setEnrolling] = useState<Person | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [keepOnDevice, setKeepOnDevice] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const setParams = useCallback(
    (updates: Record<string, string | number | null>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === "") next.delete(key);
        else next.set(key, String(value));
      }
      router.push(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [router, pathname, searchParams]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) params.set("search", search);
      if (departmentFilter) params.set("departmentId", departmentFilter);
      if (enrolmentFilter) params.set("enrolment", enrolmentFilter);

      const response = await fetch(`/api/staff?${params.toString()}`);
      if (!response.ok) throw new Error("Failed to load staff");
      const body = await response.json();

      setPeople(body.data ?? []);
      setUnlinked(body.unlinked ?? []);
      setAgentConfigured(body.agentConfigured !== false);
      setTotal(body.total ?? 0);
      setTotalPages(body.totalPages ?? 1);
    } catch {
      setError("Could not load the staff list.");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search, departmentFilter, enrolmentFilter]);

  useEffect(() => {
    // Deferred rather than called straight from the effect body: `load` sets
    // state, and doing that synchronously on mount cascades an extra render.
    void Promise.resolve().then(load);
  }, [load]);

  useEffect(() => {
    fetch("/api/departments?pageSize=500")
      .then((response) => (response.ok ? response.json() : { data: [] }))
      .then((body) => setDepartments(body.data ?? []))
      .catch(() => setDepartments([]));
  }, []);

  // Search runs on a pause rather than a keystroke: each one is a round trip
  // that joins the whole roster.
  useEffect(() => {
    if (searchDraft === search) return;
    const timer = setTimeout(() => setParams({ search: searchDraft || null, page: 1 }), 350);
    return () => clearTimeout(timer);
  }, [searchDraft, search, setParams]);

  const departmentOptions = useMemo(
    () => [
      { value: "", label: "No department", description: "" },
      ...departments
        .filter((department) => department.isActive)
        .map((department) => ({
          value: department.id,
          label: department.name,
          description: `Code: ${department.code}`,
        })),
    ],
    [departments]
  );

  const openCreate = (prefill?: Partial<typeof emptyForm>) => {
    setEditing(null);
    setForm({ ...emptyForm, ...prefill });
    // A person being imported already exists on the terminal; pushing them
    // again would just be refused as a duplicate.
    setPushToDevice(!prefill?.employeeNo);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (person: Person) => {
    setEditing(person);
    setForm({
      fullname: person.fullname,
      employeeNo: person.employeeNo,
      email: person.email,
      phone: person.phone,
      address: person.address,
      department: person.department?.id ?? "",
      position: person.position,
      joinDate: person.joinDate ? person.joinDate.split("T")[0] : "",
      isActive: person.isActive,
      isBlacklisted: person.isBlacklisted,
      blacklistReason: person.blacklistReason,
    });
    setFormError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
    setFormError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!form.fullname.trim() || !form.employeeNo.trim()) {
      setFormError("Name and employee number are both required.");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        fullname: form.fullname.trim(),
        employeeNo: form.employeeNo.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
        department: form.department || null,
        position: form.position.trim(),
        joinDate: form.joinDate ? new Date(form.joinDate).toISOString() : null,
        isActive: form.isActive,
        isBlacklisted: form.isBlacklisted,
        blacklistReason: form.blacklistReason.trim(),
        pushToDevice,
      };

      const response = await fetch(
        editing ? `/api/staff/${encodeURIComponent(editing.employeeNo)}` : "/api/staff",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not save");

      closeForm();
      setNotice(
        body.deviceWarning ??
          (editing
            ? "Saved."
            : "Created here and on the terminal. Enrol a face or card next — until then they cannot clock in.")
      );
      load();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Could not save");
    } finally {
      setSubmitting(false);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setError(null);
    try {
      const response = await fetch(
        `/api/staff/${encodeURIComponent(removing.employeeNo)}?keepOnDevice=${keepOnDevice}`,
        { method: "DELETE" }
      );
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not remove");

      setRemoving(null);
      setKeepOnDevice(false);
      setNotice(body.deviceWarning ?? "Removed here and from the terminal.");
      load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove that person.");
    }
  };

  const resync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const response = await fetch("/api/roster", { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Sync failed");
      setNotice("Roster re-read from the terminal.");
      load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reach the terminal.");
    } finally {
      setSyncing(false);
    }
  };

  const needsAttention = people.filter((person) => person.enrolment.problem).length;

  return (
    <div className="flex flex-col gap-6">
      {!agentConfigured && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Enrolment is read-only: <span className="font-mono">HIK_AGENT_TOKEN</span> is not set in
          this app&apos;s <span className="font-mono">.env</span>. Set it to the{" "}
          <span className="font-mono">CONTROL_TOKEN</span> from hik-agent to create people on the
          terminal and enrol faces from here.
        </p>
      )}

      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3 p-4`}>
        <p className="max-w-xl text-sm text-zinc-600 dark:text-zinc-400">
          The employee number is the only thing joining a person to their punches — it is their
          record on the terminal, their enrolled face, and the id on every event they generate.
          It is assigned here and pushed to the device, never auto-numbered by it.
        </p>
        <div className="flex items-center gap-2">
          <button type="button" className={ghostButtonClass} onClick={resync} disabled={syncing}>
            {syncing ? "Reading…" : "Re-read terminal"}
          </button>
          <button type="button" className={buttonClass} onClick={() => openCreate()}>
            Add staff
          </button>
        </div>
      </div>

      {needsAttention > 0 && enrolmentFilter !== "problem" && (
        <button
          type="button"
          onClick={() => setParams({ enrolment: "problem", page: 1 })}
          className="rounded-lg bg-amber-50 px-4 py-3 text-left text-sm text-amber-900 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900"
        >
          {needsAttention} {needsAttention === 1 ? "person on this page cannot" : "people on this page cannot"}{" "}
          clock in — their taps are recorded as unrecognised events with no attendance. Show only
          those.
        </button>
      )}

      <div className={`${cardClass} flex flex-wrap items-end gap-3 p-4`}>
        <div className="min-w-[220px] flex-1">
          <label className={labelClass} htmlFor="staff-search">
            Search
          </label>
          <input
            id="staff-search"
            type="text"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="Name, employee number, email, phone…"
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>Department</label>
          <Combobox
            options={departmentOptions}
            value={departmentFilter}
            onChange={(value) => setParams({ department: value || null, page: 1 })}
            placeholder="All departments"
            searchable
            className="w-48"
          />
        </div>
        <div>
          <label className={labelClass}>Device enrolment</label>
          <Combobox
            options={[
              { value: "", label: "All" },
              { value: "problem", label: "Needs attention" },
              { value: "ready", label: "Ready to clock in" },
            ]}
            value={enrolmentFilter}
            onChange={(value) => setParams({ enrolment: value || null, page: 1 })}
            searchable={false}
            clearable={false}
            className="w-48"
          />
        </div>
        <div className="ml-auto">
          <label className={labelClass}>Rows</label>
          <Combobox
            options={["10", "25", "50", "100"].map((value) => ({ value, label: value }))}
            value={String(pageSize)}
            onChange={(value) => setParams({ pageSize: value, page: 1 })}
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

      {notice && (
        <p className="flex items-start justify-between gap-3 rounded-md bg-green-50 px-4 py-2 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </button>
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-black/[.08] dark:border-white/[.145]">
        <table className="w-full text-left text-sm">
          <thead className="bg-black/[.03] dark:bg-white/[.06]">
            <tr>
              {["Name", "Employee no.", "Department", "Credentials", "Can clock in", "Actions"].map(
                (heading) => (
                  <th
                    key={heading}
                    className="px-4 py-3 font-medium text-zinc-600 dark:text-zinc-400"
                  >
                    {heading}
                  </th>
                )
              )}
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
            {!loading && people.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                  No staff found.
                </td>
              </tr>
            )}
            {people.map((person) => (
              <tr
                key={person.id}
                className={`border-t border-black/[.08] dark:border-white/[.145] ${
                  person.isBlacklisted ? "bg-red-50/50 dark:bg-red-950/20" : ""
                } ${person.isActive ? "" : "opacity-60"}`}
              >
                <td className="px-4 py-3 font-medium text-black dark:text-zinc-50">
                  {person.fullname}
                  {person.position && (
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      {person.position}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 font-mono text-zinc-600 dark:text-zinc-400">
                  {person.employeeNo}
                </td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                  {person.department
                    ? `${person.department.name} (${person.department.code})`
                    : "—"}
                </td>
                <td className="px-4 py-3">
                  <CredentialCounts enrolment={person.enrolment} />
                </td>
                <td className="px-4 py-3">
                  <EnrolmentBadge enrolment={person.enrolment} />
                  {person.enrolment.problem && (
                    <span className="mt-1 block max-w-xs text-xs text-zinc-500 dark:text-zinc-400">
                      {person.enrolment.problem}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setEnrolling(person)}
                    >
                      Credentials
                    </button>
                    <button
                      type="button"
                      className={ghostButtonClass}
                      onClick={() => openEdit(person)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={dangerButtonClass}
                      onClick={() => {
                        setRemoving(person);
                        setKeepOnDevice(false);
                      }}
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

      {!loading && total > 0 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
          </p>
          <div className="flex items-center gap-2">
            <button
              className={ghostButtonClass}
              disabled={page <= 1}
              onClick={() => setParams({ page: page - 1 })}
            >
              Previous
            </button>
            <span className="text-sm text-zinc-500 dark:text-zinc-400">
              Page {page} of {totalPages}
            </span>
            <button
              className={ghostButtonClass}
              disabled={page >= totalPages}
              onClick={() => setParams({ page: page + 1 })}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {unlinked.length > 0 && (
        <section className={`${cardClass} p-4`}>
          <h2 className="text-sm font-semibold text-black dark:text-zinc-50">
            On the terminal, not in this list
          </h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            These employee numbers are enrolled on the device. Their punches are collected, but
            with no record here no report can attribute them to anyone.
          </p>
          <ul className="mt-3 space-y-2">
            {unlinked.map((entry) => (
              <li
                key={entry.employeeNo}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-black/[.08] px-3 py-2 dark:border-white/[.145]"
              >
                <span className="text-sm text-black dark:text-zinc-50">
                  <span className="font-mono">{entry.employeeNo}</span>
                  {entry.name ? ` — ${entry.name}` : ""}
                </span>
                <span className="flex items-center gap-2">
                  <CredentialCounts enrolment={entry.enrolment} />
                  <button
                    type="button"
                    className={ghostButtonClass}
                    onClick={() =>
                      openCreate({
                        employeeNo: entry.employeeNo,
                        fullname: entry.name ?? "",
                      })
                    }
                  >
                    Add to staff
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Modal
        isOpen={formOpen}
        onClose={closeForm}
        title={editing ? `Edit ${editing.fullname}` : "Add staff"}
        size="lg"
      >
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={labelClass}>Full name *</label>
              <input
                type="text"
                value={form.fullname}
                onChange={(event) => setForm({ ...form, fullname: event.target.value })}
                placeholder="e.g. Sita Sharma"
                className={inputClass}
                required
              />
            </div>
            <div>
              <label className={labelClass}>Employee number *</label>
              <input
                type="text"
                value={form.employeeNo}
                onChange={(event) => setForm({ ...form, employeeNo: event.target.value })}
                placeholder="e.g. 1002"
                className={inputClass}
                required
                disabled={Boolean(editing)}
              />
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {editing
                  ? "Fixed once set — every punch already recorded refers to it. Remove and re-create to change it."
                  : "Sent to the terminal verbatim. Letters, digits, - and _ only."}
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={labelClass}>Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Phone</label>
              <input
                type="tel"
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>Address</label>
            <input
              type="text"
              value={form.address}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
              className={inputClass}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className={labelClass}>Department</label>
              <Combobox
                options={departmentOptions}
                value={form.department}
                onChange={(value) => setForm({ ...form, department: value })}
                placeholder="Select department"
                searchable
              />
            </div>
            <div>
              <label className={labelClass}>Position</label>
              <input
                type="text"
                value={form.position}
                onChange={(event) => setForm({ ...form, position: event.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Join date</label>
              <input
                type="date"
                value={form.joinDate}
                onChange={(event) => setForm({ ...form, joinDate: event.target.value })}
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={labelClass}>Status</label>
              <Combobox
                options={[
                  { value: "true", label: "Active" },
                  { value: "false", label: "Inactive" },
                ]}
                value={String(form.isActive)}
                onChange={(value) => setForm({ ...form, isActive: value === "true" })}
                searchable={false}
                clearable={false}
              />
            </div>
            <div>
              <label className={labelClass}>Blacklist reason</label>
              <input
                type="text"
                value={form.blacklistReason}
                onChange={(event) => setForm({ ...form, blacklistReason: event.target.value })}
                className={inputClass}
                disabled={!form.isBlacklisted}
              />
              <label className="mt-2 flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  checked={form.isBlacklisted}
                  onChange={(event) => setForm({ ...form, isBlacklisted: event.target.checked })}
                  className="rounded border-black/[.12] dark:border-white/[.16]"
                />
                Blacklisted
              </label>
            </div>
          </div>

          {!editing && (
            <label className="flex items-start gap-2 rounded-md border border-black/[.08] p-3 text-sm text-zinc-600 dark:border-white/[.145] dark:text-zinc-400">
              <input
                type="checkbox"
                checked={pushToDevice}
                onChange={(event) => setPushToDevice(event.target.checked)}
                className="mt-0.5 rounded border-black/[.12] dark:border-white/[.16]"
              />
              <span>
                Create this person on the terminal too.
                <span className="mt-1 block text-xs">
                  Leave it on unless they are already enrolled there. Without a device record
                  nothing can be enrolled against the employee number, and they cannot clock in.
                </span>
              </span>
            </label>
          )}

          {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className={ghostButtonClass} onClick={closeForm}>
              Cancel
            </button>
            <button type="submit" className={buttonClass} disabled={submitting}>
              {submitting ? "Saving…" : editing ? "Save" : "Create"}
            </button>
          </div>
        </form>
      </Modal>

      {enrolling && (
        <EnrolmentPanel
          employeeNo={enrolling.employeeNo}
          fullname={enrolling.fullname}
          onClose={() => setEnrolling(null)}
          onChanged={load}
        />
      )}

      {removing && (
        <Modal isOpen onClose={() => setRemoving(null)} title="Remove staff" size="sm">
          <div className="space-y-4">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {keepOnDevice
                ? `Remove ${removing.fullname} from this dashboard only. They stay enrolled on the terminal and can still open the door.`
                : `Remove ${removing.fullname} from this dashboard and delete them from the terminal, credentials included.`}{" "}
              Their attendance history is kept either way — past punches keep the employee number
              they were recorded against.
            </p>

            {/*
              Offered explicitly because the two are genuinely different acts.
              Deleting here while leaving them on the device is how someone ends
              up still able to open the door with no record of them anywhere.
            */}
            <label className="flex items-start gap-2 text-sm text-zinc-600 dark:text-zinc-400">
              <input
                type="checkbox"
                checked={keepOnDevice}
                onChange={(event) => setKeepOnDevice(event.target.checked)}
                className="mt-0.5 rounded border-black/[.12] dark:border-white/[.16]"
              />
              Leave them enrolled on the terminal
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                className={ghostButtonClass}
                onClick={() => setRemoving(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700"
                onClick={remove}
              >
                Remove
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
