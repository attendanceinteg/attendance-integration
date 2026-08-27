#!/usr/bin/env node
/**
 * Hikvision ISAPI probe — zero dependencies, runs on plain `node probe.mjs`.
 *
 * Built for the on-site visit: find the terminal, prove the credentials work,
 * and dump everything the integration will need into a JSON file you can take
 * home. Nothing here writes to the device.
 *
 *   node probe.mjs --discover
 *   node probe.mjs --host 192.168.1.64 --user admin --pass 'Secret123'
 *   node probe.mjs --host 192.168.1.64 --user admin --pass 'Secret123' --https
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { writeFile } from "node:fs/promises";

// ---------------------------------------------------------------- args

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const token = process.argv[i];
  if (!token.startsWith("--")) continue;
  const key = token.slice(2);
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) {
    args[key] = next;
    i++;
  } else {
    args[key] = true;
  }
}

const HOST = args.host;
const USER = args.user || "admin";
const PASS = args.pass;
const SCHEME = args.https ? "https" : "http";
const PORT = args.port || (args.https ? 443 : 80);
const DAYS = Number(args.days || 7);

// Self-signed certs are the norm on these devices. Only relax TLS on a LAN probe.
if (args.https) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

// ---------------------------------------------------------------- digest auth

const md5 = (input) => createHash("md5").update(input).digest("hex");

function parseChallenge(header) {
  const params = {};
  for (const match of header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) {
    params[match[1]] = match[2] ?? match[3];
  }
  return { scheme: header.split(/\s+/)[0], params };
}

let challenge = null;
let nonceCount = 0;

function digestHeader(method, uri) {
  const { realm, nonce, qop, opaque, algorithm } = challenge.params;
  const cnonce = randomBytes(8).toString("hex");
  const nc = String(++nonceCount).padStart(8, "0");

  const qopModes = qop ? qop.split(",").map((mode) => mode.trim()) : [];
  const useQop = qopModes.includes("auth") ? "auth" : qopModes[0] || null;

  const ha1 = md5(`${USER}:${realm}:${PASS}`);
  const ha2 = md5(`${method}:${uri}`);
  const response = useQop
    ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${useQop}:${ha2}`)
    : md5(`${ha1}:${nonce}:${ha2}`);

  const parts = [
    `username="${USER}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
  ];
  if (algorithm) parts.push(`algorithm=${algorithm}`);
  if (useQop) parts.push(`qop=${useQop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  if (opaque) parts.push(`opaque="${opaque}"`);
  return `Digest ${parts.join(", ")}`;
}

function authHeader(method, uri) {
  if (!challenge) return null;
  if (challenge.scheme.toLowerCase() === "digest") return digestHeader(method, uri);
  return `Basic ${Buffer.from(`${USER}:${PASS}`).toString("base64")}`;
}

/** Issues a request, transparently answering a 401 challenge and retrying once. */
async function isapi(method, path, body) {
  const url = `${SCHEME}://${HOST}:${PORT}${path}`;

  const send = () => {
    const headers = {};
    const auth = authHeader(method, path);
    if (auth) headers.Authorization = auth;
    if (body) headers["Content-Type"] = "application/json";
    return fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  };

  let res = await send();

  if (res.status === 401) {
    const header = res.headers.get("www-authenticate");
    if (!header) throw new Error("401 with no WWW-Authenticate header");
    challenge = parseChallenge(header);
    nonceCount = 0;
    res = await send();
  }

  const text = await res.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* XML or empty — keep the raw text */
  }
  return { status: res.status, ok: res.ok, body: parsed };
}

// ---------------------------------------------------------------- discovery

function localSubnets() {
  const subnets = [];
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        subnets.push({
          prefix: address.address.split(".").slice(0, 3).join("."),
          self: address.address,
        });
      }
    }
  }
  return subnets;
}

/** SADP is how Hikvision's own tool finds devices: a multicast inquiry on 37020. */
function sadpDiscover(timeoutMs = 4000) {
  return new Promise((resolve) => {
    const found = [];
    const socket = createSocket({ type: "udp4", reuseAddr: true });

    socket.on("message", (message) => {
      const xml = message.toString("utf8");
      const field = (tag) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
      const ip = field("IPv4Address");
      if (ip && !found.some((device) => device.ip === ip)) {
        found.push({
          ip,
          mac: field("MAC"),
          model: field("DeviceType") || field("DeviceDescription"),
          serial: field("DeviceSN"),
          software: field("SoftwareVersion"),
          activated: field("Activated"),
          httpPort: field("HttpPort"),
          source: "SADP",
        });
      }
    });

    socket.on("error", () => resolve(found));

    socket.bind(() => {
      try {
        socket.setBroadcast(true);
        const probe =
          `<?xml version="1.0" encoding="utf-8"?><Probe><Uuid>${randomUUID().toUpperCase()}</Uuid>` +
          `<Types>inquiry</Types></Probe>`;
        socket.send(probe, 37020, "239.255.255.250");
        socket.send(probe, 37020, "255.255.255.255");
      } catch {
        /* fall through to the port scan */
      }
      setTimeout(() => {
        try {
          socket.close();
        } catch {
          /* already closed */
        }
        resolve(found);
      }, timeoutMs);
    });
  });
}

function tcpOpen(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: timeoutMs });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.on("connect", () => finish(true));
    socket.on("timeout", () => finish(false));
    socket.on("error", () => finish(false));
  });
}

/**
 * An unauthenticated GET on an ISAPI path returns 401 with a Hikvision realm.
 * That is enough to positively identify the terminal without any credentials.
 */
async function identifyIsapi(host) {
  try {
    const res = await fetch(`http://${host}/ISAPI/System/deviceInfo`, {
      signal: AbortSignal.timeout(4000),
    });
    const realm = res.headers.get("www-authenticate");
    if (res.status === 401 || res.ok) {
      return { isapi: true, status: res.status, realm, server: res.headers.get("server") };
    }
    return { isapi: false, status: res.status, server: res.headers.get("server") };
  } catch {
    return { isapi: false };
  }
}

async function scanSubnet(prefix, self) {
  const hosts = [];
  for (let octet = 1; octet <= 254; octet++) {
    const ip = `${prefix}.${octet}`;
    if (ip !== self) hosts.push(ip);
  }

  const open = [];
  const CONCURRENCY = 64;
  for (let i = 0; i < hosts.length; i += CONCURRENCY) {
    const batch = hosts.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (ip) => ((await tcpOpen(ip, 80)) ? ip : null))
    );
    open.push(...results.filter(Boolean));
    process.stdout.write(`\r   scanned ${Math.min(i + CONCURRENCY, hosts.length)}/${hosts.length}…`);
  }
  process.stdout.write("\r".padEnd(60) + "\r\n");

  const identified = [];
  for (const ip of open) {
    const info = await identifyIsapi(ip);
    identified.push({ ip, ...info, source: "port-scan" });
  }
  return identified;
}

async function runDiscovery() {
  console.log("🔎 Looking for Hikvision devices…\n");

  console.log("1️⃣  SADP multicast inquiry (4s)…");
  const sadp = await sadpDiscover();
  if (sadp.length) {
    console.log(`   ✅ ${sadp.length} device(s) answered SADP:`);
    for (const device of sadp) {
      console.log(`      ${device.ip}  ${device.model ?? "?"}  sn=${device.serial ?? "?"}`);
    }
  } else {
    console.log("   ⚠️  Nothing answered. Common on guest/isolated Wi-Fi — use the scan below.");
  }

  console.log("\n2️⃣  Scanning local /24 for port 80, then fingerprinting ISAPI…");
  const scanned = [];
  for (const { prefix, self } of localSubnets()) {
    console.log(`   subnet ${prefix}.0/24 (this machine is ${self})`);
    scanned.push(...(await scanSubnet(prefix, self)));
  }

  const isapiHosts = scanned.filter((host) => host.isapi);
  if (isapiHosts.length) {
    console.log(`\n   ✅ ISAPI responders (these are Hikvision):`);
    for (const host of isapiHosts) {
      console.log(`      ${host.ip}   realm: ${host.realm ?? "n/a"}`);
    }
    console.log(`\n👉 Next: node probe.mjs --host ${isapiHosts[0].ip} --user admin --pass 'PASSWORD'`);
  } else {
    console.log(`\n   ❌ No ISAPI responders found on port 80.`);
    console.log(`   Other hosts with port 80 open: ${scanned.map((h) => h.ip).join(", ") || "none"}`);
    console.log(`   Try: the device's own screen (admin menu → Network) for its IP,`);
    console.log(`        the router's DHCP client list, or --https if HTTP is disabled.`);
  }

  return { sadp, scanned };
}

// ---------------------------------------------------------------- probe

function offsetString(date) {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  const absolute = Math.abs(minutes);
  const hh = String(Math.floor(absolute / 60)).padStart(2, "0");
  const mm = String(absolute % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

function isapiTime(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    offsetString(date)
  );
}

async function runProbe() {
  const report = { host: HOST, scheme: SCHEME, probedAt: new Date().toISOString(), steps: {} };

  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - DAYS * 86400_000);

  const steps = [
    ["deviceInfo", "GET", "/ISAPI/System/deviceInfo?format=json"],
    ["time", "GET", "/ISAPI/System/time"],
    ["networkInterface", "GET", "/ISAPI/System/Network/interfaces?format=json"],
    ["acsCapabilities", "GET", "/ISAPI/AccessControl/capabilities?format=json"],
    ["eventCapabilities", "GET", "/ISAPI/Event/notification/httpHosts/capabilities?format=json"],
    // Reveals whether another system is already receiving pushed events.
    ["httpHosts", "GET", "/ISAPI/Event/notification/httpHosts?format=json"],
    [
      "users",
      "POST",
      "/ISAPI/AccessControl/UserInfo/Search?format=json",
      { UserInfoSearchCond: { searchID: randomUUID(), searchResultPosition: 0, maxResults: 10 } },
    ],
    ["userCount", "GET", "/ISAPI/AccessControl/UserInfo/Count?format=json"],
    [
      "events",
      "POST",
      "/ISAPI/AccessControl/AcsEvent?format=json",
      {
        AcsEventCond: {
          searchID: randomUUID(),
          searchResultPosition: 0,
          maxResults: 20,
          major: 5,
          minor: 0,
          startTime: isapiTime(startTime),
          endTime: isapiTime(endTime),
        },
      },
    ],
  ];

  console.log(`🔌 Probing ${SCHEME}://${HOST}:${PORT} as "${USER}"\n`);

  for (const [name, method, path, body] of steps) {
    try {
      const result = await isapi(method, path, body);
      report.steps[name] = { method, path, request: body ?? null, ...result };
      const mark = result.ok ? "✅" : result.status === 401 ? "🔐" : "⚠️ ";
      console.log(`${mark} ${String(result.status).padEnd(4)} ${name}`);

      if (result.status === 401) {
        console.log(`\n❌ Authentication failed. Stopping.`);
        console.log(`   • Double-check the password (Hikvision locks out after ~5 bad tries).`);
        console.log(`   • If locked out, wait 30 minutes or power-cycle the device.`);
        console.log(`   • The web UI password and the device-screen admin PIN are different things.`);
        break;
      }
    } catch (error) {
      report.steps[name] = { method, path, error: String(error) };
      console.log(`❌ ---  ${name}  (${error.message})`);
      if (name === "deviceInfo") {
        console.log(`\n   Could not reach the device at all. Check:`);
        console.log(`   • Are you on the same subnet? (guest Wi-Fi is usually isolated)`);
        console.log(`   • Is HTTP disabled? Retry with --https`);
        console.log(`   • Is the web port non-standard? Retry with --port 8080`);
        break;
      }
    }
  }

  summarize(report);

  const filename =
    args.out || `hik-probe-${String(HOST).replace(/\./g, "-")}-${Date.now()}.json`;
  await writeFile(filename, JSON.stringify(report, null, 2));
  console.log(`\n💾 Full raw responses written to ${filename}`);

  return report;
}

function summarize(report) {
  const { deviceInfo, time, users, events, httpHosts } = report.steps;

  console.log(`\n${"─".repeat(58)}\nSUMMARY\n${"─".repeat(58)}`);

  const info = deviceInfo?.body?.DeviceInfo;
  if (info) {
    console.log(`Model            ${info.model}`);
    console.log(`Serial           ${info.serialNumber}   ← use this as deviceId`);
    console.log(`Firmware         ${info.firmwareVersion} (${info.firmwareReleasedDate})`);
    console.log(`Device name      ${info.deviceName}`);
  }

  if (typeof time?.body === "string") {
    const deviceTime = time.body.match(/<localTime>([^<]*)<\/localTime>/)?.[1];
    const timeZone = time.body.match(/<timeZone>([^<]*)<\/timeZone>/)?.[1];
    if (deviceTime) {
      const skewSeconds = Math.round((Date.now() - new Date(deviceTime).getTime()) / 1000);
      console.log(`Device clock     ${deviceTime}  (tz ${timeZone})`);
      console.log(
        `Clock skew       ${skewSeconds}s vs this laptop` +
          (Math.abs(skewSeconds) > 60 ? "   ⚠️  FIX THIS — every log will be wrong" : "   ✅")
      );
    }
  }

  const userList = users?.body?.UserInfoSearch?.UserInfo;
  if (Array.isArray(userList)) {
    console.log(`\nEnrolled users   ${users.body.UserInfoSearch.totalMatches ?? userList.length} total`);
    for (const user of userList.slice(0, 5)) {
      console.log(`   employeeNo=${user.employeeNo}  name=${user.name}  type=${user.userType}`);
    }
  }

  const eventList = events?.body?.AcsEvent?.InfoList;
  if (Array.isArray(eventList) && eventList.length) {
    console.log(`\nRecent events    ${events.body.AcsEvent.totalMatches ?? eventList.length} in last ${DAYS} days`);
    const attendanceValues = new Set();
    for (const event of eventList.slice(0, 5)) {
      console.log(
        `   ${event.time}  employeeNo=${event.employeeNoString ?? event.employeeNo ?? "-"}  ` +
          `name=${event.name ?? "-"}  attendanceStatus=${event.attendanceStatus ?? "-"}  ` +
          `minor=${event.minor}`
      );
    }
    for (const event of eventList) attendanceValues.add(event.attendanceStatus ?? "absent-field");

    console.log(`\n🎯 THE KEY QUESTION — attendanceStatus values seen: ${[...attendanceValues].join(", ")}`);
    if ([...attendanceValues].every((value) => value === "undefined" || value === "absent-field")) {
      console.log(`   ⚠️  Device is NOT in attendance mode. Either turn on Attendance Mode`);
      console.log(`      on the terminal, or plan to derive CheckIn/CheckOut by pairing`);
      console.log(`      each person's events per day (first = in, last = out).`);
    } else {
      console.log(`   ✅ Device reports real check-in/check-out. Maps straight to your`);
      console.log(`      AttendanceLog.status field.`);
    }
  } else if (events) {
    console.log(`\nRecent events    none in the last ${DAYS} days — try --days 30`);
  }

  const hosts = httpHosts?.body?.HttpHostNotificationList?.HttpHostNotification;
  if (Array.isArray(hosts)) {
    const active = hosts.filter((host) => host.url && host.url !== "/");
    console.log(
      `\nPush targets     ${active.length ? "⚠️  ALREADY CONFIGURED — do not overwrite:" : "none configured (safe to add yours)"}`
    );
    for (const host of active) {
      console.log(`   → ${host.protocolType}://${host.ipAddress}:${host.portNo}${host.url}`);
    }
  }
}

// ---------------------------------------------------------------- main

async function main() {
  if (args.discover || !HOST) {
    if (!HOST && !args.discover) {
      console.log("No --host given, running discovery.\n");
    }
    await runDiscovery();
    if (!HOST) return;
  }

  if (!PASS) {
    console.error("❌ --pass is required to probe a device.");
    process.exit(1);
  }

  await runProbe();
}

main().catch((error) => {
  console.error("💥", error);
  process.exit(1);
});
