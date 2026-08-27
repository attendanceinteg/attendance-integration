import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Staff } from "@/models/Staff";
import { Department } from "@/models/Department";
import { DeviceEmployee } from "@/models/DeviceEmployee";
import { Punch } from "@/models/Punch";
import { AgentError, callAgent } from "@/lib/agent";
import { enrolmentOf } from "../route";
import { toCivil } from "@/lib/deviceTime";
import { classifyEvent } from "@/lib/eventCodes";

void Department;

/**
 * Routes are keyed on `employeeNo` rather than on the Mongo `_id`, because
 * that is the identifier shared with the terminal — the same value the URL,
 * the device record and every punch all refer to.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ employeeNo: string }> }
) {
  const { employeeNo } = await params;

  await connectToDatabase();

  const [person, rosterEntry, recentPunches] = await Promise.all([
    Staff.findOne({ employeeNo }).populate("department", "name code").lean(),
    DeviceEmployee.findOne({ employeeNo }).lean(),
    Punch.find({ employeeNo }).sort({ punchedAt: -1 }).limit(10).lean(),
  ]);

  if (!person) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  return NextResponse.json({
    data: {
      id: String(person._id),
      fullname: person.fullname,
      employeeNo: person.employeeNo,
      email: person.email ?? "",
      phone: person.phone ?? "",
      address: person.address ?? "",
      department: person.department
        ? {
            id: String(person.department._id),
            name: person.department.name,
            code: person.department.code,
          }
        : null,
      position: person.position ?? "",
      joinDate: person.joinDate ?? null,
      isActive: person.isActive !== false,
      isBlacklisted: Boolean(person.isBlacklisted),
      blacklistReason: person.blacklistReason ?? "",
      enrolment: enrolmentOf(rosterEntry as Record<string, unknown> | null),
      recentPunches: recentPunches.map((punch) => ({
        id: String(punch._id),
        timestamp: toCivil(punch.punchedAt).toISOString(),
        kind: classifyEvent(punch).kind,
        major: punch.major,
        minor: punch.minor,
      })),
    },
  });
}

/**
 * Updates the HR record, and mirrors the name to the terminal when it changes.
 *
 * The name is pushed because it is what the device shows on its own screen and
 * what appears in its logs; letting the two diverge makes on-site debugging
 * needlessly confusing. `employeeNo` is deliberately NOT editable — it is the
 * join key for every punch already recorded, and changing it would orphan that
 * history. Delete and re-create if it genuinely has to change.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ employeeNo: string }> }
) {
  const { employeeNo } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  await connectToDatabase();

  const existing = await Staff.findOne({ employeeNo }).lean();
  if (!existing) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  const update: Record<string, unknown> = {};

  for (const field of ["fullname", "email", "phone", "address", "position", "blacklistReason"]) {
    if (typeof body[field] === "string") {
      const value = (body[field] as string).trim();
      if (field === "fullname" && !value) {
        return NextResponse.json({ error: "Full name cannot be empty" }, { status: 400 });
      }
      update[field] = value;
    }
  }

  if (typeof body.department === "string") update.department = body.department || null;

  if (typeof body.joinDate === "string" && body.joinDate) {
    update.joinDate = new Date(body.joinDate);
  } else if (body.joinDate === null || body.joinDate === "") {
    update.joinDate = null;
  }

  for (const field of ["isActive", "isBlacklisted"]) {
    if (typeof body[field] === "boolean") update[field] = body[field];
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  }

  const nameChanged =
    typeof update.fullname === "string" && update.fullname !== existing.fullname;
  const validityChanged =
    typeof body.validFrom === "string" || typeof body.validUntil === "string";

  let deviceWarning: string | null = null;

  if (nameChanged || validityChanged) {
    try {
      await callAgent({
        method: "PUT",
        path: `/control/employees/${encodeURIComponent(employeeNo)}`,
        body: {
          name: update.fullname ?? existing.fullname,
          beginTime: typeof body.validFrom === "string" ? body.validFrom : undefined,
          endTime: typeof body.validUntil === "string" ? body.validUntil : undefined,
        },
      });
    } catch (error) {
      if (error instanceof AgentError) {
        // The HR edit is still worth keeping — it is the device mirror that is
        // now behind, and saying so is more useful than discarding the edit.
        deviceWarning = `Saved here, but the terminal was not updated: ${error.message}`;
      } else {
        throw error;
      }
    }
  }

  await Staff.updateOne({ employeeNo }, update);

  return NextResponse.json({ ok: true, employeeNo, deviceWarning });
}

/**
 * Removes a person from the dashboard and, unless asked not to, from the
 * terminal.
 *
 * Their punches are never touched. History has to stay auditable, and a punch
 * with no matching staff record still renders — it shows the employee number
 * and is flagged as unlinked, which is the honest representation.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ employeeNo: string }> }
) {
  const { employeeNo } = await params;
  const keepOnDevice = request.nextUrl.searchParams.get("keepOnDevice") === "true";

  await connectToDatabase();

  const person = await Staff.findOne({ employeeNo }).lean();
  if (!person) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  let deviceWarning: string | null = null;

  if (!keepOnDevice) {
    try {
      await callAgent({
        method: "DELETE",
        path: `/control/employees/${encodeURIComponent(employeeNo)}`,
      });
    } catch (error) {
      if (error instanceof AgentError) {
        return NextResponse.json(
          {
            error:
              `Could not remove this person from the terminal, so nothing was deleted. ` +
              `${error.message} They would otherwise stay able to open the door with no ` +
              `record of them here.`,
            deviceReason: error.deviceReason,
          },
          { status: error.status }
        );
      }
      throw error;
    }
  } else {
    deviceWarning = "Removed here only — they are still enrolled on the terminal.";
  }

  await Staff.deleteOne({ employeeNo });

  return NextResponse.json({ ok: true, deviceWarning });
}
