import type { IsapiClient } from "./client.js";
import { paginate, type Page } from "./pagination.js";
import { toIsapiTime } from "./time.js";

/**
 * Only `serialNo`, `time`, `major` and `minor` are dependable. Everything else
 * is absent on some events — a stranger or a failed authentication produces no
 * `employeeNoString` at all, which is normal (spec section 4).
 */
export interface AcsEvent {
  major: number;
  minor: number;
  time: string;
  serialNo: number;
  employeeNoString?: string;
  employeeNo?: number | string;
  name?: string;
  cardNo?: string;
  currentVerifyMode?: string;
  attendanceStatus?: string;
  mask?: string;
  doorNo?: number;
  [key: string]: unknown;
}

interface AcsEventResponse {
  AcsEvent?: {
    searchID?: string;
    responseStatusStrg?: string;
    numOfMatches?: number;
    totalMatches?: number;
    InfoList?: AcsEvent[];
  };
}

export interface FetchEventsOptions {
  startTime: Date;
  endTime: Date;
  searchId: string;
  offsetMinutes: number;
  pageSize: number;
  pageCap: number;
}

/**
 * Yields every access-control event in the window.
 *
 * `major`/`minor` are both 0 — every event type is returned and filtered in
 * application code, because the code sets vary by firmware and are far easier
 * to debug against stored raw rows than against a device query.
 */
export async function* fetchEvents(
  client: IsapiClient,
  options: FetchEventsOptions
): AsyncGenerator<AcsEvent, void, void> {
  const { startTime, endTime, searchId, offsetMinutes, pageSize, pageCap } = options;

  const fetchPage = async (position: number): Promise<Page<AcsEvent>> => {
    const response = await client.postJson<AcsEventResponse>(
      "/ISAPI/AccessControl/AcsEvent?format=json",
      {
        AcsEventCond: {
          // Must stay constant across every page of this one search.
          searchID: searchId,
          searchResultPosition: position,
          // The device caps this near 30 regardless of what is requested.
          maxResults: pageSize,
          major: 0,
          minor: 0,
          startTime: toIsapiTime(startTime, offsetMinutes),
          endTime: toIsapiTime(endTime, offsetMinutes),
        },
      }
    );

    const payload = response?.AcsEvent;
    return {
      items: payload?.InfoList ?? [],
      status: payload?.responseStatusStrg ?? "OK",
      numOfMatches: payload?.numOfMatches ?? 0,
      totalMatches: payload?.totalMatches ?? 0,
    };
  };

  yield* paginate(fetchPage, pageCap);
}
