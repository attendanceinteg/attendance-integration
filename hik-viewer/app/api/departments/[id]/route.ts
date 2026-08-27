import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Department } from "@/models/Department";
import { Staff } from "@/models/Staff";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let body: { name?: unknown; code?: unknown; description?: unknown; managerId?: unknown; isActive?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const update: Record<string, unknown> = {};
  if (typeof body.name === "string" && body.name.trim()) update.name = body.name.trim();
  if (typeof body.code === "string" && body.code.trim()) update.code = body.code.trim().toUpperCase();
  if (typeof body.description === "string") update.description = body.description.trim();
  if (typeof body.managerId === "string") update.managerId = body.managerId || null;
  if (typeof body.isActive === "boolean") update.isActive = body.isActive;

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  }

  await connectToDatabase();

  try {
    const department = await Department.findByIdAndUpdate(id, update, { new: true }).lean();
    if (!department) {
      return NextResponse.json({ error: "Department not found" }, { status: 404 });
    }
    return NextResponse.json({
      data: {
        id: String(department._id),
        name: department.name,
        code: department.code,
        description: department.description,
        managerId: department.managerId ? String(department.managerId) : null,
        isActive: department.isActive,
        createdAt: department.createdAt,
        updatedAt: department.updatedAt,
      },
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: number }).code === 11000) {
      return NextResponse.json({ error: `Department name or code already exists` }, { status: 409 });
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

  const staffInDept = await Staff.countDocuments({ department: id });
  if (staffInDept > 0) {
    return NextResponse.json(
      { error: `Cannot delete department with ${staffInDept} assigned staff. Reassign or remove them first.` },
      { status: 409 }
    );
  }

  const department = await Department.findByIdAndDelete(id).lean();
  if (!department) {
    return NextResponse.json({ error: "Department not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}