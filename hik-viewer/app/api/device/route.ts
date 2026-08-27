import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Device } from "@/models/Device";
import { Punch } from "@/models/Punch";
import { DeviceEmployee } from "@/models/DeviceEmployee";
import { agentHealth, isAgentConfigured } from "@/lib/agent";
import { toCivil } from "@/lib/deviceTime";

/**
 * Whether attendance is actually being collected.
 *
 * The worst failure here is silent: the poller stops, nobody notices, and a
 * week of attendance is simply missing. Two independent sources are reported —
 * the `devices` row in Mongo (which survives the agent being down) and
 * hik-agent's own /health (which knows things the database does not, like a
 * halt on refused credentials).
 */
export async function GET() {
  await connectToDatabase();

  const [devices, health] = await Promise.all([Device.find({}).lean(), agentHealth()]);

  const enriched = await Promise.all(
    devices.map(async (device) => {
      const deviceId = String(device._id);

      const [punches, latest, unidentified, enrolled] = await Promise.all([
        Punch.countDocuments({ deviceId }),
        Punch.findOne({ deviceId }).sort({ punchedAt: -1 }).lean(),
        // The headline symptom of an unenrolled roster, counted over the
        // window where it is actionable rather than over all history.
        Punch.countDocuments({
          deviceId,
          major: 5,
          employeeNo: null,
          punchedAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        }),
        DeviceEmployee.countDocuments({ active: { $ne: false } }),
      ]);

      return {
        id: deviceId,
        name: device.name,
        host: device.host,
        model: device.model ?? null,
        firmwareVersion: device.firmwareVersion ?? null,
        serialNumber: device.serialNumber ?? null,
        lastCursor: device.lastCursor ?? null,
        lastSeenAt: device.lastSeenAt ?? null,
        lastSuccessAt: device.lastSuccessAt ?? null,
        lastError: device.lastError ?? null,
        consecutiveFailures: device.consecutiveFailures ?? 0,
        punches,
        latestPunchAt: latest ? toCivil(latest.punchedAt).toISOString() : null,
        unidentifiedLast7Days: unidentified,
        enrolledOnDevice: enrolled,
      };
    })
  );

  return NextResponse.json({
    data: enriched,
    agent: health,
    agentReachable: health !== null,
    agentConfigured: isAgentConfigured(),
  });
}
