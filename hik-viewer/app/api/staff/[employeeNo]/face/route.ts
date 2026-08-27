import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Staff } from "@/models/Staff";
import { AgentError, callAgent } from "@/lib/agent";

/** Matches hik-agent's MAX_FACE_IMAGE_BYTES default; the agent enforces it too. */
const MAX_IMAGE_BYTES = 2_000_000;

/**
 * Enrols a face photo for one person.
 *
 * This is the step whose absence produced the anonymous punches: without it
 * the terminal has a name for the employee number but nothing to match a face
 * against, so every attempt to clock in is recorded with no `employeeNoString`.
 *
 * The photo is not stored here. It lives on the terminal, which is the only
 * thing that needs it, and keeping biometric data out of the application
 * database is the better default besides.
 */
export async function POST(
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

  const image = typeof body.image === "string" ? body.image : "";
  if (!image) {
    return NextResponse.json({ error: "A photo is required" }, { status: 400 });
  }

  // Rough decoded size from the base64 length — enough to reject an oversized
  // upload before it is relayed to a device that will simply time out on it.
  const payload = image.replace(/^data:[^;]+;base64,/, "");
  if (Math.floor((payload.length * 3) / 4) > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: `Photo must be under ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)}MB` },
      { status: 413 }
    );
  }

  await connectToDatabase();

  const person = await Staff.findOne({ employeeNo }).lean();
  if (!person) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  try {
    await callAgent({
      method: "POST",
      path: `/control/employees/${encodeURIComponent(employeeNo)}/face`,
      body: {
        image: payload,
        contentType: typeof body.contentType === "string" ? body.contentType : "image/jpeg",
        name: person.fullname,
      },
      // The device does the face-detection pass itself and is not quick at it.
      timeoutMs: 60_000,
    });
  } catch (error) {
    if (error instanceof AgentError) {
      return NextResponse.json(
        { error: error.message, deviceReason: error.deviceReason, hint: hintFor(error.deviceReason) },
        { status: error.status }
      );
    }
    throw error;
  }

  return NextResponse.json({ ok: true, employeeNo });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ employeeNo: string }> }
) {
  const { employeeNo } = await params;

  try {
    await callAgent({
      method: "DELETE",
      path: `/control/employees/${encodeURIComponent(employeeNo)}/face`,
    });
  } catch (error) {
    if (error instanceof AgentError) {
      return NextResponse.json(
        { error: error.message, deviceReason: error.deviceReason },
        { status: error.status }
      );
    }
    throw error;
  }

  return NextResponse.json({ ok: true, employeeNo });
}

/**
 * The device's refusal codes are terse and, on their own, leave whoever is
 * enrolling with nothing to try next.
 */
function hintFor(reason: string | null): string | null {
  if (!reason) return null;

  const hints: Record<string, string> = {
    lowFaceQuality:
      "The terminal could not find a usable face. Use a well-lit, front-facing photo " +
      "with the whole head visible and no sunglasses or mask.",
    faceDataDuplicate: "That face is already enrolled against another employee number.",
    exceedMaxFaceNum: "The terminal's face library is full.",
    badParameters: "The terminal rejected the request — check the employee exists on the device.",
    deviceBusy: "The terminal is busy. Wait a moment and try again.",
  };

  return hints[reason] ?? null;
}
