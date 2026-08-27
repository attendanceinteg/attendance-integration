import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes } from "node:crypto";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

export interface MockStats {
  maxConcurrent: number;
  requestCount: number;
  gaps: number[];
  searchIds: string[];
  positions: number[];
  startTimes: string[];
  /** Last multipart face upload, decoded — lets tests assert the encoding. */
  lastFaceUpload: { record: any; imageBytes: number; contentType: string } | null;
  /** Every enrolment write the device received, in order. */
  writes: { method: string; path: string; body: any }[];
}

export function startMockDevice(opts: { user: string; pass: string; totalEvents: number }) {
  const realm = "DS-K1T320EFWX-B";
  const nonce = randomBytes(16).toString("hex");
  const stats: MockStats = {
    maxConcurrent: 0,
    requestCount: 0,
    gaps: [],
    searchIds: [],
    positions: [],
    startTimes: [],
    lastFaceUpload: null,
    writes: [],
  };
  let inFlight = 0;
  let lastAt = 0;

  const events = Array.from({ length: opts.totalEvents }, (_, i) => ({
    major: 5,
    minor: i % 7 === 0 ? 38 : 75,
    time: `2026-08-25T09:${String(i % 60).padStart(2, "0")}:00+05:45`,
    serialNo: 1000 + i,
    ...(i % 11 === 0 ? {} : { employeeNoString: `100${i % 4}`, name: `Staff ${i % 4}` }),
    currentVerifyMode: "cardOrFaceOrFp",
    attendanceStatus: "undefined",
  }));

  /** FPID -> enrolled image size. Empty means the person cannot authenticate. */
  const faces = new Map<string, number>();
  const users = new Map<string, any>();

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    inFlight++;
    stats.maxConcurrent = Math.max(stats.maxConcurrent, inFlight);
    stats.requestCount++;
    const now = Date.now();
    if (lastAt) stats.gaps.push(now - lastAt);
    lastAt = now;

    const done = (code: number, body: string, type = "application/json") => {
      res.writeHead(code, { "Content-Type": type });
      res.end(body);
      inFlight--;
    };

    const auth = req.headers.authorization;
    if (!auth) {
      res.writeHead(401, {
        "WWW-Authenticate": `Digest qop="auth", realm="${realm}", nonce="${nonce}", opaque="0ABC"`,
        "Content-Type": "application/json",
      });
      res.end(JSON.stringify({ statusCode: 4, statusString: "Invalid Operation" }));
      inFlight--;
      return;
    }

    // Verify the digest response exactly as the device would.
    const p = Object.fromEntries(
      [...auth.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)].map((m) => [m[1], m[2] ?? m[3]])
    ) as Record<string, string>;
    const ha1 = md5(`${opts.user}:${realm}:${opts.pass}`);
    const ha2 = md5(`${req.method}:${p.uri}`);
    const expected = md5(`${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`);

    if (p.response !== expected || p.username !== opts.user) {
      return done(
        401,
        JSON.stringify({ statusCode: 4, statusString: "Unauthorized", retryLoginTime: 3, lockStatus: "unlock" })
      );
    }

    const url = req.url ?? "";

    if (url.startsWith("/ISAPI/System/deviceInfo")) {
      return done(
        200,
        `<?xml version="1.0"?><DeviceInfo><deviceName>Access Controller</deviceName>` +
          `<model>DS-K1T320EFWX-B</model><serialNumber>DS-K1T320EFWX20240101AACH123</serialNumber>` +
          `<firmwareVersion>V3.5.20</firmwareVersion><macAddress>a4:d5:c2:75:cd:66</macAddress>` +
          `</DeviceInfo>`,
        "application/xml"
      );
    }

    if (url.startsWith("/ISAPI/AccessControl/AcsEvent")) {
      const body = await readJson(req);
      const cond = body.AcsEventCond ?? {};
      stats.searchIds.push(cond.searchID);
      stats.positions.push(cond.searchResultPosition);
      stats.startTimes.push(cond.startTime);

      // The device silently returns nothing when the offset is missing/wrong.
      if (!/[+-]\d{2}:\d{2}$/.test(String(cond.startTime))) {
        return done(200, JSON.stringify({ AcsEvent: { responseStatusStrg: "NO MATCH", numOfMatches: 0, totalMatches: 0 } }));
      }

      const pos = Number(cond.searchResultPosition) || 0;
      const size = Math.min(Number(cond.maxResults) || 30, 30); // device caps at 30
      const slice = events.slice(pos, pos + size);
      const more = pos + slice.length < events.length;

      return done(
        200,
        JSON.stringify({
          AcsEvent: {
            searchID: cond.searchID,
            responseStatusStrg: slice.length === 0 ? "NO MATCH" : more ? "MORE" : "OK",
            numOfMatches: slice.length,
            totalMatches: events.length,
            InfoList: slice,
          },
        })
      );
    }

    // ---------------------------------------------------------- enrolment
    const ok = () =>
      done(200, JSON.stringify({ statusCode: 1, statusString: "OK", subStatusCode: "ok" }));

    if (url.startsWith("/ISAPI/Intelligent/FDLib/FDSetUp")) {
      const raw = await readRaw(req);
      const boundary = /boundary=(\S+)/.exec(req.headers["content-type"] ?? "")?.[1];
      if (!boundary) return done(200, JSON.stringify({ statusCode: 4, subStatusCode: "badParameters" }));

      const parsed = parseMultipart(raw, boundary);
      const recordPart = parsed.find((part) => part.name === "FaceDataRecord");
      const imagePart = parsed.find((part) => part.name === "img");
      if (!recordPart || !imagePart) {
        return done(200, JSON.stringify({ statusCode: 4, subStatusCode: "badParameters" }));
      }

      const record = JSON.parse(recordPart.data.toString("utf8"));
      stats.lastFaceUpload = {
        record,
        imageBytes: imagePart.data.length,
        contentType: imagePart.contentType,
      };

      // The real device refuses a photo it cannot find a face in, with HTTP 200.
      if (imagePart.data.length < 32) {
        return done(200, JSON.stringify({ statusCode: 4, subStatusCode: "lowFaceQuality" }));
      }

      faces.set(String(record.FPID), imagePart.data.length);
      return ok();
    }

    if (url.startsWith("/ISAPI/Intelligent/FDLib/FDSearch/Delete")) {
      const body = await readJson(req);
      stats.writes.push({ method: req.method ?? "", path: "FDSearch/Delete", body });
      for (const entry of body.FPID ?? []) faces.delete(String(entry.value));
      return ok();
    }

    if (url.startsWith("/ISAPI/Intelligent/FDLib/FDSearch")) {
      const body = await readJson(req);
      const fpid = String(body.FPID ?? "");
      const match = faces.has(fpid) ? [{ FPID: fpid, faceURL: `http://mock/${fpid}.jpg` }] : [];
      return done(
        200,
        JSON.stringify({
          responseStatusStrg: "OK",
          numOfMatches: match.length,
          totalMatches: match.length,
          MatchList: match,
        })
      );
    }

    if (url.startsWith("/ISAPI/AccessControl/UserInfo/Search")) {
      const body = await readJson(req);
      const cond = body.UserInfoSearchCond ?? {};
      const all = [...users.values()];
      const pos = Number(cond.searchResultPosition) || 0;
      const slice = all.slice(pos, pos + (Number(cond.maxResults) || 30));
      return done(
        200,
        JSON.stringify({
          UserInfoSearch: {
            searchID: cond.searchID,
            responseStatusStrg: slice.length === 0 ? "NO MATCH" : "OK",
            numOfMatches: slice.length,
            totalMatches: all.length,
            UserInfo: slice,
          },
        })
      );
    }

    if (url.startsWith("/ISAPI/AccessControl/UserInfo/Record")) {
      const body = await readJson(req);
      stats.writes.push({ method: req.method ?? "", path: "UserInfo/Record", body });
      const employeeNo = String(body.UserInfo?.employeeNo ?? "");
      if (users.has(employeeNo)) {
        return done(200, JSON.stringify({ statusCode: 6, subStatusCode: "employeeNoAlreadyExist" }));
      }
      users.set(employeeNo, body.UserInfo);
      return ok();
    }

    if (url.startsWith("/ISAPI/AccessControl/UserInfo/Delete")) {
      const body = await readJson(req);
      stats.writes.push({ method: req.method ?? "", path: "UserInfo/Delete", body });
      for (const entry of body.UserInfoDetail?.EmployeeNoList ?? []) {
        users.delete(String(entry.employeeNo));
        faces.delete(String(entry.employeeNo));
      }
      return ok();
    }

    if (url.startsWith("/ISAPI/AccessControl/CardInfo/Record")) {
      const body = await readJson(req);
      stats.writes.push({ method: req.method ?? "", path: "CardInfo/Record", body });
      return ok();
    }

    return done(404, JSON.stringify({ statusCode: 6, statusString: "Invalid Content" }));
  };

  const server = createServer((req, res) => void handler(req, res));
  return { server, stats };
}

function readRaw(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

interface MockPart {
  name: string;
  filename?: string;
  contentType: string;
  data: Buffer;
}

/** Just enough multipart parsing to prove the client encodes it correctly. */
function parseMultipart(raw: Buffer, boundary: string): MockPart[] {
  const parts: MockPart[] = [];
  const delimiter = Buffer.from(`--${boundary}`, "utf8");
  const separator = Buffer.from("\r\n\r\n", "utf8");

  let cursor = raw.indexOf(delimiter);
  while (cursor !== -1) {
    const start = cursor + delimiter.length;
    if (raw.subarray(start, start + 2).toString() === "--") break;

    const next = raw.indexOf(delimiter, start);
    if (next === -1) break;

    const section = raw.subarray(start + 2, next - 2); // trim the CRLFs
    const split = section.indexOf(separator);
    if (split === -1) break;

    const headers = section.subarray(0, split).toString("utf8");
    parts.push({
      name: /name="([^"]*)"/.exec(headers)?.[1] ?? "",
      filename: /filename="([^"]*)"/.exec(headers)?.[1],
      contentType: /Content-Type:\s*(\S+)/i.exec(headers)?.[1] ?? "",
      data: section.subarray(split + separator.length),
    });

    cursor = next;
  }

  return parts;
}

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve({});
      }
    });
  });
}
