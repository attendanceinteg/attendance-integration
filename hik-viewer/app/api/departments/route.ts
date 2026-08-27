import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Department } from "@/models/Department";
import { Staff } from "@/models/Staff";

export async function GET(request: NextRequest) {
  await connectToDatabase();

  const params = request.nextUrl.searchParams;
  const page = Math.max(1, Math.trunc(Number(params.get("page")) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(params.get("pageSize")) || 25)));
  const search = params.get("search")?.trim() || "";
  const isActive = params.get("isActive");
  const sortBy = params.get("sortBy") || "name";
  const sortOrder = params.get("sortOrder") === "desc" ? -1 : 1;

  const filter: Record<string, unknown> = {};
  if (search) {
    filter.$or = [
      { name: { $regex: search, $options: "i" } },
      { code: { $regex: search, $options: "i" } },
      { description: { $regex: search, $options: "i" } },
    ];
  }
  if (isActive !== null && isActive !== "") {
    filter.isActive = isActive === "true";
  }

  const sort: Record<string, 1 | -1> = { [sortBy]: sortOrder };

  const [departments, total] = await Promise.all([
    Department.find(filter).sort(sort).skip((page - 1) * pageSize).limit(pageSize).lean(),
    Department.countDocuments(filter),
  ]);

  const managerIds = departments
    .map((d) => d.managerId)
    .filter(Boolean);
  const managers = await Staff.find({ _id: { $in: managerIds } }).lean();
  const managerMap = new Map(managers.map((m) => [String(m._id), m.fullname]));

  return NextResponse.json({
    data: departments.map((dept) => ({
      id: String(dept._id),
      name: dept.name,
      code: dept.code,
      description: dept.description,
      managerId: dept.managerId ? String(dept.managerId) : null,
      managerName: dept.managerId ? managerMap.get(String(dept.managerId)) : null,
      isActive: dept.isActive,
      createdAt: dept.createdAt,
      updatedAt: dept.updatedAt,
    })),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}

export async function POST(request: NextRequest) {
  let body: { name?: unknown; code?: unknown; description?: unknown; managerId?: unknown; isActive?: unknown };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const managerId = typeof body.managerId === "string" && body.managerId ? body.managerId : null;
  const isActive = typeof body.isActive === "boolean" ? body.isActive : true;

  if (!name || !code) {
    return NextResponse.json({ error: "name and code are required" }, { status: 400 });
  }

  await connectToDatabase();

  try {
    const department = await Department.create({ name, code, description, managerId, isActive });
    return NextResponse.json(
      {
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
      },
      { status: 201 }
    );
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: number }).code === 11000) {
      return NextResponse.json({ error: `Department name or code already exists` }, { status: 409 });
    }
    throw error;
  }
}