import type { IsapiClient } from "./client.js";
import { fromIsapiTime } from "./time.js";

/** These endpoints are XML-only; a tag reader beats adding an XML dependency. */
function tag(xml: string, name: string): string | undefined {
  return xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1];
}

export interface DeviceInfo {
  deviceName?: string;
  model?: string;
  serialNumber?: string;
  firmwareVersion?: string;
  firmwareReleasedDate?: string;
  macAddress?: string;
  deviceType?: string;
}

export async function getDeviceInfo(client: IsapiClient): Promise<DeviceInfo> {
  const xml = await client.getXml("/ISAPI/System/deviceInfo");
  return {
    deviceName: tag(xml, "deviceName"),
    model: tag(xml, "model"),
    serialNumber: tag(xml, "serialNumber"),
    firmwareVersion: tag(xml, "firmwareVersion"),
    firmwareReleasedDate: tag(xml, "firmwareReleasedDate"),
    macAddress: tag(xml, "macAddress"),
    deviceType: tag(xml, "deviceType"),
  };
}

export interface DeviceTime {
  raw: string;
  localTime?: string;
  timeZone?: string;
  timeMode?: string;
  /** Positive means the device clock is behind this machine. */
  skewSeconds: number | null;
}

export async function getDeviceTime(
  client: IsapiClient,
  offsetMinutes: number
): Promise<DeviceTime> {
  const xml = await client.getXml("/ISAPI/System/time");
  const localTime = tag(xml, "localTime");
  const parsed = localTime ? fromIsapiTime(localTime, offsetMinutes) : null;

  return {
    raw: xml,
    localTime,
    timeZone: tag(xml, "timeZone"),
    timeMode: tag(xml, "timeMode"),
    skewSeconds: parsed ? Math.round((Date.now() - parsed.getTime()) / 1000) : null,
  };
}
