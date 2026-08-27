import { NextRequest, NextResponse } from "next/server";
import { AgentError, callAgent } from "@/lib/agent";

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ employeeNo: string; cardNo: string }> }
) {
  const { employeeNo, cardNo } = await params;

  try {
    await callAgent({
      method: "DELETE",
      path:
        `/control/employees/${encodeURIComponent(employeeNo)}` +
        `/cards/${encodeURIComponent(cardNo)}`,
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

  return NextResponse.json({ ok: true, employeeNo, cardNo });
}
