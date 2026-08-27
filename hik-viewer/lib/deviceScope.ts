import { connectToDatabase } from "@/lib/mongodb";
import { Device } from "@/models/Device";

/**
 * The `attendancelogs` collection is shared with the retired ZKTeco terminal,
 * whose rows carry `deviceId: "192.168.1.201"` and employee ids that mean
 * nothing to a Hikvision employee number. Including them would attribute one
 * device's attendance to another device's people.
 *
 * The `devices` collection is written only by hik-agent, so its ids are
 * exactly the Hikvision terminals — no hardcoded list to fall out of date.
 */
let cache: { ids: string[]; at: number } | null = null;
const TTL_MS = 60_000;

export async function hikDeviceIds(): Promise<string[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.ids;

  await connectToDatabase();
  const devices = await Device.find({}, { _id: 1 }).lean();
  const ids = devices.map((device) => String(device._id));

  cache = { ids, at: Date.now() };
  return ids;
}

/**
 * A `deviceId` filter clause scoped to the Hikvision terminals.
 *
 * With no device registered yet this matches nothing rather than everything —
 * an empty dashboard is a visible problem, whereas silently folding in ZKTeco
 * history is not.
 */
export async function hikDeviceFilter(): Promise<{ deviceId: { $in: string[] } }> {
  return { deviceId: { $in: await hikDeviceIds() } };
}
