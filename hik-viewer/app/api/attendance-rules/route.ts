import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { AttendanceRule } from "@/models/AttendanceRule";
import { Department } from "@/models/Department";

export async function GET(request: NextRequest) {
  await connectToDatabase();

  const params = request.nextUrl.searchParams;
  const page = Math.max(1, Math.trunc(Number(params.get("page")) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(params.get("pageSize")) || 25)));
  const search = params.get("search")?.trim() || "";
  const departmentId = params.get("departmentId");
  const isActive = params.get("isActive");
  const sortBy = params.get("sortBy") || "createdAt";
  const sortOrder = params.get("sortOrder") === "desc" ? -1 : 1;

  const filter: Record<string, unknown> = {};
  if (search) {
    filter.$or = [
      { "department.name": { $regex: search, $options: "i" } },
      { "department.code": { $regex: search, $options: "i" } },
    ];
  }
  if (departmentId) filter.department = departmentId;
  if (isActive !== null && isActive !== "") filter.isActive = isActive === "true";

  const sort: Record<string, 1 | -1> = { [sortBy]: sortOrder };

  const [rules, total] = await Promise.all([
    AttendanceRule.find(filter)
      .populate("department", "name code isActive")
      .sort(sort)
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    AttendanceRule.countDocuments(filter),
  ]);

  return NextResponse.json({
    data: rules.map((rule) => ({
      id: String(rule._id),
      department: rule.department
        ? { id: String(rule.department._id), name: rule.department.name, code: rule.department.code, isActive: rule.department.isActive }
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
    })),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const department = typeof body.department === "string" ? body.department : "";
  const checkInEarlyMinutes = typeof body.checkInEarlyMinutes === "number" ? body.checkInEarlyMinutes : 0;
  const checkInLateMinutes = typeof body.checkInLateMinutes === "number" ? body.checkInLateMinutes : 0;
  const checkOutEarlyMinutes = typeof body.checkOutEarlyMinutes === "number" ? body.checkOutEarlyMinutes : 0;
  const checkOutLateMinutes = typeof body.checkOutLateMinutes === "number" ? body.checkOutLateMinutes : 0;
  const gracePeriodMinutes = typeof body.gracePeriodMinutes === "number" ? body.gracePeriodMinutes : 0;
  const workHoursPerDay = typeof body.workHoursPerDay === "number" ? body.workHoursPerDay : 8;
  const workDays = Array.isArray(body.workDays) ? body.workDays.map(Number).filter((n) => n >= 0 && n <= 6) : [1, 2, 3, 4, 5];
  const shiftStartTime = typeof body.shiftStartTime === "string" ? body.shiftStartTime : "";
  const shiftEndTime = typeof body.shiftEndTime === "string" ? body.shiftEndTime : "";
  const isActive = typeof body.isActive === "boolean" ? body.isActive : true;
  const effectiveFrom = typeof body.effectiveFrom === "string" && body.effectiveFrom ? new Date(body.effectiveFrom) : null;
  const effectiveTo = typeof body.effectiveTo === "string" && body.effectiveTo ? new Date(body.effectiveTo) : null;

  if (!department) {
    return NextResponse.json({ error: "department is required" }, { status: 400 });
  }

  await connectToDatabase();

  const dept = await Department.findById(department);
  if (!dept) {
    return NextResponse.json({ error: "Department not found" }, { status: 404 });
  }

  const existing = await AttendanceRule.findOne({ department, isActive: true });
  if (existing) {
    return NextResponse.json({ error: "Active attendance rule already exists for this department" }, { status: 409 });
  }

  try {
    const rule = await AttendanceRule.create({
      department,
      checkInEarlyMinutes,
      checkInLateMinutes,
      checkOutEarlyMinutes,
      checkOutLateMinutes,
      gracePeriodMinutes,
      workHoursPerDay,
      workDays,
      shiftStartTime,
      shiftEndTime,
      isActive,
      effectiveFrom,
      effectiveTo,
    });
    return NextResponse.json(
      {
        data: {
          id: String(rule._id),
          department: { id: String(dept._id), name: dept.name, code: dept.code },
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
      },
      { status: 201 }
    );
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: number }).code === 11000) {
      return NextResponse.json({ error: `Attendance rule for this department already exists` }, { status: 409 });
    }
    throw error;
  }
}