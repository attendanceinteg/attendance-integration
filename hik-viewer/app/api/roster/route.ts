import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { DeviceEmployee } from "@/models/DeviceEmployee";
import { Staff } from "@/models/Staff";
import { AgentError, callAgent } from "@/lib/agent";
import { enrolmentOf } from "../staff/route";

/**
 * The terminal's own roster, as last mirrored by hik-agent.
 *
 * Kept separate from Staff because they answer different questions: Staff is
 * who the business employs, this is who the door will actually open for. The
 * gap between the two is where attendance goes missing, so the dashboard shows
 * both rather than pretending they are one list.
 */
export async function GET(request: NextRequest) {
  await connectToDatabase();

  const includeInactive = request.nextUrl.searchParams.get("includeInactive") === "true";

  const filter = includeInactive ? {} : { active: { $ne: false } };
  const [roster, people] = await Promise.all([
    DeviceEmployee.find(filter).sort({ employeeNo: 1 }).lean(),
    Staff.find({}, { employeeNo: 1, fullname: 1 }).lean(),
  ]);

  const staffByEmployeeNo = new Map(
    people.map((person) => [person.employeeNo, person.fullname])
  );

  return NextResponse.json({
    data: roster.map((entry) => ({
      employeeNo: entry.employeeNo,
      name: entry.name ?? null,
      userType: entry.userType ?? null,
      active: entry.active !== false,
      lastSyncedAt: entry.lastSyncedAt ?? null,
      linkedTo: staffByEmployeeNo.get(entry.employeeNo) ?? null,
      enrolment: enrolmentOf(entry as Record<string, unknown>),
    })),
    total: roster.length,
  });
}

/** Re-reads the roster from the terminal now, rather than waiting for the hourly sync. */
export async function POST() {
  try {
    const result = await callAgent<{ ok: boolean; result: unknown }>({
      method: "POST",
      path: "/control/sync",
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AgentError) {
      return NextResponse.json(
        { error: error.message, haltedOnAuth: error.haltedOnAuth },
        { status: error.status }
      );
    }
    throw error;
  }
}
