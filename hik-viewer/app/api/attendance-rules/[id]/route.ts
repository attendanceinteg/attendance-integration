import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { AttendanceRule } from "@/models/AttendanceRule";
import { Department } from "@/models/Department";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const update: Record<string, unknown> = {};

  const numberFields = [
    "checkInEarlyMinutes",
    "checkInLateMinutes",
    "checkOutEarlyMinutes",
    "checkOutLateMinutes",
    "gracePeriodMinutes",
    "workHoursPerDay",
  ];
  for (const field of numberFields) {
    if (typeof body[field] === "number") update[field] = body[field];
  }

  if (Array.isArray(body.workDays)) {
    update.workDays = body.workDays.map(Number).filter((n) => n >= 0 && n <= 6);
  }

  const stringFields = ["shiftStartTime", "shiftEndTime"];
  for (const field of stringFields) {
    if (typeof body[field] === "string") update[field] = body[field];
  }

  if (typeof body.isActive === "boolean") update.isActive = body.isActive;

  if (typeof body.effectiveFrom === "string" && body.effectiveFrom) {
    update.effectiveFrom = new Date(body.effectiveFrom);
  } else if (body.effectiveFrom === null || body.effectiveFrom === "") {
    update.effectiveFrom = null;
  }

  if (typeof body.effectiveTo === "string" && body.effectiveTo) {
    update.effectiveTo = new Date(body.effectiveTo);
  } else if (body.effectiveTo === null || body.effectiveTo === "") {
    update.effectiveTo = null;
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  }

  await connectToDatabase();

  try {
    const rule = await AttendanceRule.findByIdAndUpdate(id, update, { new: true }).populate("department", "name code").lean();
    if (!rule) {
      return NextResponse.json({ error: "Attendance rule not found" }, { status: 404 });
    }
    return NextResponse.json({
      data: {
        id: String(rule._id),
        department: rule.department
          ? { id: String(rule.department._id), name: rule.department.name, code: rule.department.code }
          : null,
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
        effectiveFrom: rule.effectiveFrom,
        effectiveTo: rule.effectiveTo,
        createdAt: rule.createdAt,
        updatedAt: rule.updatedAt,
      },
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: number }).code === 11000) {
      return NextResponse.json({ error: `Attendance rule for this department already exists` }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  await connectToDatabase();

  const rule = await AttendanceRule.findByIdAndDelete(id).lean();
  if (!rule) {
    return NextResponse.json({ error: "Attendance rule not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}