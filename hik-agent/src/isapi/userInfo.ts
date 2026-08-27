import type { IsapiClient } from "./client.js";
import { paginate, type Page } from "./pagination.js";
import { assertOk } from "./status.js";

export interface UserInfo {
  employeeNo: string;
  name?: string;
  userType?: string;
  Valid?: {
    enable?: boolean;
    beginTime?: string;
    endTime?: string;
    timeType?: string;
  };
  [key: string]: unknown;
}

interface UserInfoSearchResponse {
  UserInfoSearch?: {
    searchID?: string;
    responseStatusStrg?: string;
    numOfMatches?: number;
    totalMatches?: number;
    UserInfo?: UserInfo[];
  };
}

export async function* fetchUsers(
  client: IsapiClient,
  options: { searchId: string; pageSize: number; pageCap: number }
): AsyncGenerator<UserInfo, void, void> {
  const fetchPage = async (position: number): Promise<Page<UserInfo>> => {
    const response = await client.postJson<UserInfoSearchResponse>(
      "/ISAPI/AccessControl/UserInfo/Search?format=json",
      {
        UserInfoSearchCond: {
          searchID: options.searchId,
          searchResultPosition: position,
          maxResults: options.pageSize,
        },
      }
    );

    const payload = response?.UserInfoSearch;
    return {
      items: payload?.UserInfo ?? [],
      status: payload?.responseStatusStrg ?? "OK",
      numOfMatches: payload?.numOfMatches ?? 0,
      totalMatches: payload?.totalMatches ?? 0,
    };
  };

  yield* paginate(fetchPage, options.pageCap);
}

export interface CreateUserInput {
  employeeNo: string;
  name: string;
  userType?: string;
  beginTime?: string;
  endTime?: string;
}

/**
 * Creates an employee on the device.
 *
 * `employeeNo` is the only join key between device and database, so it must
 * come from the existing staff records — never from device auto-numbering.
 * An expired `Valid.endTime` silently stops the user authenticating, hence the
 * far-future default.
 */
export async function createUser(client: IsapiClient, input: CreateUserInput): Promise<void> {
  const response = await client.postJson("/ISAPI/AccessControl/UserInfo/Record?format=json", {
    UserInfo: {
      employeeNo: String(input.employeeNo),
      name: input.name,
      userType: input.userType ?? "normal",
      Valid: {
        enable: true,
        beginTime: input.beginTime ?? "2026-01-01T00:00:00",
        endTime: input.endTime ?? "2036-01-01T00:00:00",
        timeType: "local",
      },
    },
  });

  assertOk(response, "User creation");
}

export async function modifyUser(client: IsapiClient, input: CreateUserInput): Promise<void> {
  const response = await client.putJson("/ISAPI/AccessControl/UserInfo/Modify?format=json", {
    UserInfo: {
      employeeNo: String(input.employeeNo),
      name: input.name,
      userType: input.userType ?? "normal",
      Valid: {
        enable: true,
        beginTime: input.beginTime ?? "2026-01-01T00:00:00",
        endTime: input.endTime ?? "2036-01-01T00:00:00",
        timeType: "local",
      },
    },
  });

  assertOk(response, "User update");
}

/**
 * Removes a person from the terminal.
 *
 * Their credentials go with them, but their punches stay in the database —
 * history has to remain joinable, so `DeviceEmployee` is flagged inactive by
 * the next roster sync rather than deleted.
 */
export async function deleteUser(client: IsapiClient, employeeNo: string): Promise<void> {
  const response = await client.putJson("/ISAPI/AccessControl/UserInfo/Delete?format=json", {
    UserInfoDetail: {
      mode: "byEmployeeNo",
      EmployeeNoList: [{ employeeNo: String(employeeNo) }],
    },
  });

  assertOk(response, "User deletion");
}

/** How full the terminal's user store is. Handy before a bulk import. */
export async function getUserCount(
  client: IsapiClient
): Promise<{ userNumber?: number; maxUserNumber?: number }> {
  const response = await client.getJson<{
    UserInfoCount?: { userNumber?: number; maxUserNumber?: number };
  }>("/ISAPI/AccessControl/UserInfo/Count?format=json");

  return response?.UserInfoCount ?? {};
}
