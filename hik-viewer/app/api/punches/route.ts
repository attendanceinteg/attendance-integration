import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Punch } from "@/models/Punch";
import { Staff } from "@/models/Staff";
import { DeviceEmployee } from "@/models/DeviceEmployee";
import { punchDayRange, toCivil } from "@/lib/deviceTime";
import { classifyEvent, verifyModeLabel, type EventKind } from "@/lib/eventCodes";

/**
 * Raw authentication events, exactly as the terminal sent them.
 *
 * This page exists because the derived attendance view cannot show what is
 * missing. An event where nobody was recognised produces no check-in, so on
 * the attendance page it is invisible — the person simply is not there that
 * day, indistinguishable from someone who stayed home. Here it is a row that
 * says what happened.
 */
export async function GET(request: NextRequest) {
  await connectToDatabase();

  const params = request.nextUrl.searchParams;
  const employeeNo = params.get("employeeNo");
  const from = params.get("from"); // AD YYYY-MM-DD at the device offset, inclusive
  const to = params.get("to");
  const kind = params.get("kind") as EventKind | null;
  const page = Math.max(1, Math.trunc(Number(params.get("page")) || 1));
  const pageSize = Math.min(200, Math.max(1, Math.trunc(Number(params.get("pageSize")) || 25)));

  const filter: Record<string, unknown> = {};
  if (employeeNo) filter.employeeNo = employeeNo;

  const range = punchDayRange(from, to);
  if (Object.keys(range).length > 0) filter.punchedAt = range;

  // Kind is a property of the event, so it maps onto the query rather than
  // being filtered after paging — otherwise page 2 would be missing rows.
  if (kind === "identified") filter.employeeNo = { $ne: null };
  if (kind === "unrecognised") {
    filter.employeeNo = null;
    filter.major = 5;
  }
  if (kind === "system") {
    filter.employeeNo = null;
    filter.major = { $ne: 5 };
  }

  const [punches, total, unrecognisedInRange] = await Promise.all([
    Punch.find(filter)
      .sort({ punchedAt: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Punch.countDocuments(filter),
    Punch.countDocuments({
      ...(Object.keys(range).length > 0 ? { punchedAt: range } : {}),
      employeeNo: null,
      major: 5,
    }),
  ]);

  const employeeNos = [
    ...new Set(punches.map((punch) => punch.employeeNo).filter(Boolean)),
  ] as string[];

  // Staff names win; the device roster is the fallback so this page is
  // readable before anyone has been given an HR record.
  const [people, rosterEntries] = await Promise.all([
    Staff.find({ employeeNo: { $in: employeeNos } }).lean(),
    DeviceEmployee.find({ employeeNo: { $in: employeeNos } }).lean(),
  ]);

  const nameByEmployeeNo = new Map<string, string>();
  for (const entry of rosterEntries) {
    if (entry.name) nameByEmployeeNo.set(entry.employeeNo, entry.name);
  }
  for (const person of people) nameByEmployeeNo.set(person.employeeNo, person.fullname);

  const linked = new Set(people.map((person) => person.employeeNo));

  return NextResponse.json({
    data: punches.map((punch) => {
      const raw = (punch.raw ?? {}) as Record<string, unknown>;
      const classification = classifyEvent(punch);

      return {
        id: String(punch._id),
        employeeNo: punch.employeeNo,
        fullname: punch.employeeNo
          ? (nameByEmployeeNo.get(punch.employeeNo) ?? null)
          : null,
        // Whether this punch can ever reach the attendance page.
        linked: punch.employeeNo ? linked.has(punch.employeeNo) : false,
        kind: classification.kind,
        kindLabel: classification.label,
        kindHint: classification.hint,
        timestamp: toCivil(punch.punchedAt).toISOString(),
        major: punch.major,
        minor: punch.minor,
        verifyMode: verifyModeLabel(raw.currentVerifyMode as string | undefined),
        attendanceStatus: (raw.attendanceStatus as string) ?? null,
        serialNo: punch.serialNo,
        deviceId: punch.deviceId,
      };
    }),
    // Surfaced as a banner: a run of these is the signature of a roster with
    // no credentials enrolled.
    unrecognisedInRange,
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}
