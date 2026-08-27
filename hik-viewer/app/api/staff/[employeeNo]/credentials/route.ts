import { NextRequest, NextResponse } from "next/server";
import { AgentError, callAgent } from "@/lib/agent";

interface AgentCredentials {
  employeeNo: string;
  onDevice: boolean;
  faces: number;
  cards: { cardNo: string; cardType?: string }[];
}

/**
 * Asks the terminal directly what credentials one person has.
 *
 * The roster mirror in Mongo is refreshed hourly and carries counts only; this
 * is the live view, and it lists the individual card numbers so they can be
 * removed. It costs several device round trips, so it is fetched on demand
 * when someone opens the enrolment panel rather than for every row of a list.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ employeeNo: string }> }
) {
  const { employeeNo } = await params;

  try {
    const credentials = await callAgent<AgentCredentials>({
      method: "GET",
      path: `/control/employees/${encodeURIComponent(employeeNo)}/credentials`,
    });

    return NextResponse.json({ data: credentials });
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
