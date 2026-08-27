/**
 * Shared paging for the ISAPI search endpoints (AcsEvent, UserInfo/Search).
 * Both use the same `responseStatusStrg` protocol: OK / MORE / NO MATCH.
 */

export interface Page<T> {
  items: T[];
  status: string;
  numOfMatches: number;
  totalMatches: number;
}

export function normalizeStatus(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, " ");
}

/**
 * Walks every page of one search, yielding items as they arrive.
 *
 * `pageCap` bounds the loop so a firmware quirk — a permanent "MORE", or a
 * page that reports matches it does not return — cannot spin forever.
 */
export async function* paginate<T>(
  fetchPage: (position: number) => Promise<Page<T>>,
  pageCap: number
): AsyncGenerator<T, void, void> {
  let position = 0;

  for (let pageIndex = 0; pageIndex < pageCap; pageIndex++) {
    const page = await fetchPage(position);

    if (normalizeStatus(page.status) === "NO MATCH") return;

    for (const item of page.items) yield item;

    if (normalizeStatus(page.status) !== "MORE") return;

    // Trust the reported count, but never let the cursor stall: a "MORE" with
    // no forward progress would otherwise loop until the cap.
    const advance = page.numOfMatches > 0 ? page.numOfMatches : page.items.length;
    if (advance <= 0) return;

    position += advance;
    if (page.totalMatches > 0 && position >= page.totalMatches) return;
  }

  console.warn(
    `⚠️  Page cap of ${pageCap} reached — stopping this search early. ` +
      `Increase PAGE_CAP if this is legitimate, or investigate a firmware paging bug.`
  );
}
