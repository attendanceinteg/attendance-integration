import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { DeviceEmployee } from "./db/models/DeviceEmployee.js";
import type { IsapiClient } from "./isapi/client.js";
import { fetchUsers } from "./isapi/userInfo.js";

export interface EmployeeSyncResult {
  onDevice: number;
  upserted: number;
  deactivated: number;
}

/**
 * Reconciles the local roster mirror with what is actually enrolled on the
 * terminal. Records that vanish from the device are flagged inactive rather
 * than deleted — their punches remain, and the history has to stay joinable.
 */
export async function syncEmployees(client: IsapiClient): Promise<EmployeeSyncResult> {
  const syncedAt = new Date();
  const seen: string[] = [];

  for await (const user of fetchUsers(client, {
    searchId: randomUUID(),
    pageSize: config.poller.pageSize,
    pageCap: config.poller.pageCap,
  })) {
    const employeeNo = String(user.employeeNo ?? "").trim();
    if (!employeeNo) continue;

    seen.push(employeeNo);

    await DeviceEmployee.updateOne(
      { employeeNo },
      {
        $set: {
          name: user.name,
          userType: user.userType,
          validBeginTime: user.Valid?.beginTime,
          validEndTime: user.Valid?.endTime,
          validEnabled: user.Valid?.enable,
          active: true,
          lastSyncedAt: syncedAt,
          raw: user,
        },
      },
      { upsert: true }
    );
  }

  // Guard against wiping the roster if a partial fetch returned nothing.
  let deactivated = 0;
  if (seen.length > 0) {
    const result = await DeviceEmployee.updateMany(
      { employeeNo: { $nin: seen }, active: true },
      { $set: { active: false, lastSyncedAt: syncedAt } }
    );
    deactivated = result.modifiedCount ?? 0;
  }

  return { onDevice: seen.length, upserted: seen.length, deactivated };
}
