import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { AttendanceLog } from "@/models/AttendanceLog";
import { Staff } from "@/models/Staff";
import { Department } from "@/models/Department";
import { hikDeviceFilter } from "@/lib/deviceScope";
import { logDayRange } from "@/lib/deviceTime";
import {
  dayMinutes,
  groupByPersonDay,
  round,
  totalsFor,
  type PersonDay,
} from "@/lib/attendanceMath";

void Department;

interface StaffRecord {
  employeeNo: string;
  fullname: string;
  department?: { name: string; code: string } | null;
}

export async function GET(request: NextRequest) {
  await connectToDatabase();

  const params = request.nextUrl.searchParams;
  const reportType = params.get("type") || "summary";
  const from = params.get("from");
  const to = params.get("to");
  const employeeNo = params.get("employeeNo");
  const departmentId = params.get("departmentId");
  const page = Math.max(1, Math.trunc(Number(params.get("page")) || 1));
  const pageSize = Math.min(200, Math.max(1, Math.trunc(Number(params.get("pageSize")) || 25)));
  const search = params.get("search")?.trim() || "";
  const sortBy = params.get("sortBy") || (reportType === "daily" ? "timestamp" : "fullname");
  const sortOrder = params.get("sortOrder") === "asc" ? 1 : -1;

  const filter: Record<string, unknown> = { ...(await hikDeviceFilter()) };
  if (employeeNo) filter.userId = employeeNo;

  const range = logDayRange(from, to);
  if (Object.keys(range).length > 0) filter.timestamp = range;

  if (departmentId) {
    const inDepartment = await Staff.find({ department: departmentId }, { employeeNo: 1 }).lean();
    const employeeNos = inDepartment.map((person) => person.employeeNo);
    // An empty department must return nothing, not everything.
    filter.userId = employeeNos.length > 0 ? { $in: employeeNos } : "___none___";
  }

  const loadStaff = async (employeeNos: string[]): Promise<Map<string, StaffRecord>> => {
    const people = await Staff.find({ employeeNo: { $in: employeeNos } })
      .populate("department", "name code")
      .lean();

    return new Map(
      people.map((person) => [
        person.employeeNo,
        {
          employeeNo: person.employeeNo,
          fullname: person.fullname,
          department: person.department
            ? {
                name: (person.department as { name: string }).name,
                code: (person.department as { code: string }).code,
              }
            : null,
        },
      ])
    );
  };

  const matchesSearch = (row: {
    fullname: string;
    employeeNo: string;
    department: { name: string; code: string } | null;
  }) => {
    if (!search) return true;
    const query = search.toLowerCase();
    return (
      row.fullname.toLowerCase().includes(query) ||
      row.employeeNo.toLowerCase().includes(query) ||
      Boolean(row.department?.name.toLowerCase().includes(query)) ||
      Boolean(row.department?.code.toLowerCase().includes(query))
    );
  };

  if (reportType === "summary") {
    const logs = await AttendanceLog.find(filter).sort({ userId: 1, timestamp: 1 }).lean();
    const byPerson = groupByPersonDay(logs);
    const staffById = await loadStaff([...byPerson.keys()]);

    let data = [...byPerson.entries()].map(([id, days]) => {
      const person = staffById.get(id);
      const totals = totalsFor(days);

      return {
        employeeNo: id,
        fullname: person?.fullname ?? "Not in staff list",
        linked: Boolean(person),
        department: person?.department ?? null,
        totalDaysPresent: totals.daysPresent,
        // Named so nobody reads an average over days that have no end time.
        incompleteDays: totals.incompleteDays,
        totalCheckIns: totals.checkIns,
        totalCheckOuts: totals.checkOuts,
        totalMinutes: totals.totalMinutes,
        totalHours: totals.totalHours,
        avgHoursPerDay: totals.avgHoursPerDay,
      };
    });

    data = data.filter(matchesSearch);

    data.sort((a, b) => {
      const left = a[sortBy as keyof typeof a] ?? "";
      const right = b[sortBy as keyof typeof b] ?? "";
      if (left < right) return sortOrder === 1 ? -1 : 1;
      if (left > right) return sortOrder === 1 ? 1 : -1;
      return 0;
    });

    return NextResponse.json({
      data: data.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: data.length,
      totalPages: Math.max(1, Math.ceil(data.length / pageSize)),
    });
  }

  if (reportType === "daily") {
    // Searching by name means resolving names to employee numbers first, so
    // the search participates in the query and paging stays correct.
    if (search) {
      const matched = await Staff.find(
        {
          $or: [
            { fullname: { $regex: search, $options: "i" } },
            { employeeNo: { $regex: search, $options: "i" } },
          ],
        },
        { employeeNo: 1 }
      ).lean();

      const employeeNos = matched.map((person) => person.employeeNo);
      filter.userId = employeeNos.length > 0 ? { $in: employeeNos } : "___none___";
    }

    const [logs, total] = await Promise.all([
      AttendanceLog.find(filter)
        .sort({ [sortBy]: sortOrder })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      AttendanceLog.countDocuments(filter),
    ]);

    const staffById = await loadStaff([...new Set(logs.map((log) => log.userId))]);

    return NextResponse.json({
      data: logs.map((log) => {
        const person = staffById.get(log.userId);
        return {
          id: String(log._id),
          employeeNo: log.userId,
          fullname: person?.fullname ?? "Not in staff list",
          linked: Boolean(person),
          department: person?.department ?? null,
          timestamp: log.timestamp,
          status: log.status,
          deviceId: log.deviceId,
        };
      }),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  }

  if (reportType === "calendar") {
    const logs = await AttendanceLog.find(filter).sort({ timestamp: 1 }).lean();
    const byPerson = groupByPersonDay(logs);
    const staffById = await loadStaff([...byPerson.keys()]);

    // Re-pivot person -> day into day -> person for the calendar view.
    const byDay = new Map<string, { employeeNo: string; day: PersonDay }[]>();
    for (const [id, days] of byPerson) {
      for (const [dayKey, day] of days) {
        const entries = byDay.get(dayKey) ?? [];
        entries.push({ employeeNo: id, day });
        byDay.set(dayKey, entries);
      }
    }

    let data = [...byDay.entries()]
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([date, entries]) => ({
        date,
        people: entries.map(({ employeeNo: id, day }) => {
          const person = staffById.get(id);
          const { minutes, incomplete } = dayMinutes(day);
          const sortedIns = [...day.checkIns].sort((a, b) => a.getTime() - b.getTime());
          const sortedOuts = [...day.checkOuts].sort((a, b) => a.getTime() - b.getTime());

          return {
            employeeNo: id,
            fullname: person?.fullname ?? "Not in staff list",
            linked: Boolean(person),
            department: person?.department ?? null,
            checkIns: sortedIns.map((date) => date.toISOString()),
            checkOuts: sortedOuts.map((date) => date.toISOString()),
            firstCheckIn: sortedIns[0]?.toISOString() ?? null,
            lastCheckOut: sortedOuts[sortedOuts.length - 1]?.toISOString() ?? null,
            hours: round(minutes / 60),
            incomplete,
          };
        }),
      }));

    if (search) {
      data = data
        .map((day) => ({ ...day, people: day.people.filter(matchesSearch) }))
        .filter((day) => day.people.length > 0);
    }

    return NextResponse.json({
      data: data.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: data.length,
      totalPages: Math.max(1, Math.ceil(data.length / pageSize)),
    });
  }

  return NextResponse.json({ error: "Invalid report type" }, { status: 400 });
}
