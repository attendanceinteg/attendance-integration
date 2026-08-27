/**
 * Credential enrolment — face, card, and the user record they hang off.
 *
 * This is the piece the terminal cannot do without: a `UserInfo` record with
 * no credential attached authenticates nobody. The device still emits an event
 * for the attempt, but with no `employeeNoString`, which is why an unenrolled
 * roster shows up downstream as a pile of anonymous punches rather than as an
 * obvious error.
 */
import type { IsapiClient } from "./client.js";
import { paginate, type Page } from "./pagination.js";
import { assertOk } from "./status.js";

/**
 * The face library a standalone access terminal keeps locally. `blackFD` is
 * the enrolment library (the name is Hikvision's, and is not a denylist);
 * `FDID` 1 is the only library these terminals expose.
 */
const FACE_LIB = { faceLibType: "blackFD", FDID: "1" } as const;

export interface FaceRecord {
  FPID: string;
  name?: string;
  faceURL?: string;
  modelData?: string;
  [key: string]: unknown;
}

interface FaceSearchResponse {
  searchID?: string;
  responseStatusStrg?: string;
  numOfMatches?: number;
  totalMatches?: number;
  MatchList?: { FPID?: string; faceURL?: string; [key: string]: unknown }[];
}

/**
 * Enrols (or replaces) a face for one employee.
 *
 * `FPID` is the employee number, which is what ties a recognised face back to
 * a punch. Re-running for the same FPID overwrites rather than duplicating.
 */
export async function setFace(
  client: IsapiClient,
  input: { employeeNo: string; image: Buffer; contentType?: string; name?: string }
): Promise<void> {
  const record: Record<string, unknown> = {
    ...FACE_LIB,
    FPID: String(input.employeeNo),
  };
  if (input.name) record.name = input.name;

  const response = await client.postMultipart("/ISAPI/Intelligent/FDLib/FDSetUp?format=json", [
    {
      name: "FaceDataRecord",
      value: JSON.stringify(record),
      contentType: "application/json",
    },
    {
      name: "img",
      value: input.image,
      filename: `${input.employeeNo}.jpg`,
      contentType: input.contentType ?? "image/jpeg",
    },
  ]);

  assertOk(response, "Face enrolment");
}

export async function deleteFace(client: IsapiClient, employeeNo: string): Promise<void> {
  const response = await client.putJson(
    `/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json&FDID=${FACE_LIB.FDID}` +
      `&faceLibType=${FACE_LIB.faceLibType}`,
    { FPID: [{ value: String(employeeNo) }] }
  );

  assertOk(response, "Face deletion");
}

/** Every face enrolled for one employee. Empty means they cannot authenticate. */
export async function findFaces(
  client: IsapiClient,
  employeeNo: string
): Promise<FaceRecord[]> {
  const response = await client.postJson<FaceSearchResponse>(
    "/ISAPI/Intelligent/FDLib/FDSearch?format=json",
    {
      searchResultPosition: 0,
      maxResults: 10,
      ...FACE_LIB,
      FPID: String(employeeNo),
    }
  );

  return (response?.MatchList ?? []).map((match) => ({
    ...match,
    FPID: String(match.FPID ?? employeeNo),
  }));
}

export interface CardInfo {
  employeeNo: string;
  cardNo: string;
  cardType?: string;
  [key: string]: unknown;
}

interface CardSearchResponse {
  CardInfoSearch?: {
    searchID?: string;
    responseStatusStrg?: string;
    numOfMatches?: number;
    totalMatches?: number;
    CardInfo?: CardInfo[];
  };
}

export async function* fetchCards(
  client: IsapiClient,
  options: { searchId: string; pageSize: number; pageCap: number; employeeNo?: string }
): AsyncGenerator<CardInfo, void, void> {
  const fetchPage = async (position: number): Promise<Page<CardInfo>> => {
    const condition: Record<string, unknown> = {
      searchID: options.searchId,
      searchResultPosition: position,
      maxResults: options.pageSize,
    };
    if (options.employeeNo) condition.EmployeeNoList = [{ employeeNo: String(options.employeeNo) }];

    const response = await client.postJson<CardSearchResponse>(
      "/ISAPI/AccessControl/CardInfo/Search?format=json",
      { CardInfoSearchCond: condition }
    );

    const payload = response?.CardInfoSearch;
    return {
      items: payload?.CardInfo ?? [],
      status: payload?.responseStatusStrg ?? "OK",
      numOfMatches: payload?.numOfMatches ?? 0,
      totalMatches: payload?.totalMatches ?? 0,
    };
  };

  yield* paginate(fetchPage, options.pageCap);
}

export async function addCard(
  client: IsapiClient,
  input: { employeeNo: string; cardNo: string; cardType?: string }
): Promise<void> {
  const response = await client.postJson("/ISAPI/AccessControl/CardInfo/Record?format=json", {
    CardInfo: {
      employeeNo: String(input.employeeNo),
      cardNo: String(input.cardNo),
      cardType: input.cardType ?? "normalCard",
    },
  });

  assertOk(response, "Card enrolment");
}

export async function deleteCard(client: IsapiClient, cardNo: string): Promise<void> {
  const response = await client.putJson("/ISAPI/AccessControl/CardInfo/Delete?format=json", {
    CardInfoDelCond: { CardNoList: [{ cardNo: String(cardNo) }] },
  });

  assertOk(response, "Card deletion");
}
