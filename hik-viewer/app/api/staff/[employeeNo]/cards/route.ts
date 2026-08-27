import { NextRequest, NextResponse } from "next/server";
import { AgentError, callAgent } from "@/lib/agent";

/**
 * Assigns a card to one person.
 *
 * A card is a useful second credential: it keeps someone able to clock in when
 * face recognition is struggling — a cold morning, a new haircut, a mask — and
 * it is the only credential that can be enrolled without the person present.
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

  // Kept as a string throughout: card numbers carry leading zeros that a
  // numeric round-trip would silently eat, and the device compares them as text.
  const cardNo = typeof body.cardNo === "string" ? body.cardNo.trim() : "";
  if (!/^[0-9]{1,20}$/.test(cardNo)) {
    return NextResponse.json(
      { error: "Card number must be 1–20 digits" },
      { status: 400 }
    );
  }

  try {
    await callAgent({
      method: "POST",
      path: `/control/employees/${encodeURIComponent(employeeNo)}/cards`,
      body: { cardNo, cardType: typeof body.cardType === "string" ? body.cardType : undefined },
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

  return NextResponse.json({ ok: true, employeeNo, cardNo }, { status: 201 });
}
