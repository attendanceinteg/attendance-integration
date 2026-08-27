import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { AttendanceLog } from "@/models/AttendanceLog";
import { Staff } from "@/models/Staff";
import { hikDeviceFilter } from "@/lib/deviceScope";
import { logDayRange } from "@/lib/deviceTime";

/**
 * Derived check-ins and check-outs, written by hik-agent's session derivation.
 *
 * Scoped to the Hikvision terminals: `attendancelogs` still holds rows from
 * the retired ZKTeco device whose `userId`s are ZKTeco-issued numbers, and
 * those collide with nothing but would be attributed to whoever happens to
 * hold the same Hikvision employee number.
 */
export async function GET(request: NextRequest) {
  await connectToDatabase();

  const params = request.nextUrl.searchParams;
  const employeeNo = params.get("employeeNo");
  const from = params.get("from"); // AD YYYY-MM-DD, inclusive
  const to = params.get("to");
  const page = Math.max(1, Math.trunc(Number(params.get("page")) || 1));
  const pageSize = Math.min(200, Math.max(1, Math.trunc(Number(params.get("pageSize")) || 25)));

  const filter: Record<string, unknown> = { ...(await hikDeviceFilter()) };
  if (employeeNo) filter.userId = employeeNo;

  const range = logDayRange(from, to);
  if (Object.keys(range).length > 0) filter.timestamp = range;

  const [logs, total] = await Promise.all([
    AttendanceLog.find(filter)
      .sort({ timestamp: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    AttendanceLog.countDocuments(filter),
  ]);

  const employeeNos = [...new Set(logs.map((log) => log.userId))];
  const people = await Staff.find({ employeeNo: { $in: employeeNos } }).lean();
  const nameByEmployeeNo = new Map(
    people.map((person) => [person.employeeNo, person.fullname])
  );

  return NextResponse.json({
    data: logs.map((log) => ({
      id: String(log._id),
      employeeNo: log.userId,
      fullname: nameByEmployeeNo.get(log.userId) ?? null,
      timestamp: log.timestamp,
      status: log.status,
      deviceId: log.deviceId,
    })),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}
