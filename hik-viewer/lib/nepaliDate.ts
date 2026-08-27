import NepaliDate from "nepali-date-converter";

export const BS_MONTH_NAMES = [
  "Baishakh",
  "Jestha",
  "Ashadh",
  "Shrawan",
  "Bhadra",
  "Ashwin",
  "Kartik",
  "Mangsir",
  "Poush",
  "Magh",
  "Falgun",
  "Chaitra",
] as const;

export interface BsDate {
  year: number;
  month: number; // 0-11
  day: number;
}

interface AdDate {
  year: number;
  month: number; // 0-11
  day: number;
}

// Anchor conversions at noon UTC so reading the result back with local
// Date getters can never roll into the adjacent calendar day, regardless
// of which timezone the server process happens to run in.
const noonUtc = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day, 12, 0, 0));

function adToBs(ad: AdDate): BsDate {
  const n = NepaliDate.fromAD(noonUtc(ad.year, ad.month, ad.day));
  return { year: n.getYear(), month: n.getMonth(), day: n.getDate() };
}

function bsToAd(bs: BsDate): AdDate {
  const { year, month, date } = new NepaliDate(bs.year, bs.month, bs.day).getAD();
  return { year, month, day: date };
}

function utcDateToBs(date: Date): BsDate {
  return adToBs({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
  });
}

export function todayBs(): BsDate {
  return utcDateToBs(new Date());
}

/** Number of days in a BS month (0-11), matching the current calendar system's variable month lengths. */
export function daysInBsMonth(year: number, month: number): number {
  const next = month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 };
  const firstOfNextAd = bsToAd({ year: next.year, month: next.month, day: 1 });
  const prevDayMs =
    noonUtc(firstOfNextAd.year, firstOfNextAd.month, firstOfNextAd.day).getTime() -
    24 * 60 * 60 * 1000;
  const prevDay = new Date(prevDayMs);
  return adToBs({
    year: prevDay.getUTCFullYear(),
    month: prevDay.getUTCMonth(),
    day: prevDay.getUTCDate(),
  }).day;
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** Converts a BS calendar date to an AD "YYYY-MM-DD" string for use as a query boundary. */
export function bsToIsoDay(bs: BsDate): string {
  const ad = bsToAd(bs);
  return `${ad.year}-${pad(ad.month + 1)}-${pad(ad.day)}`;
}

/** Converts a stored UTC timestamp to its BS calendar date, for display. */
export function timestampToBs(date: Date | string): BsDate {
  return utcDateToBs(new Date(date));
}

export function formatBs(bs: BsDate): string {
  return `${bs.day} ${BS_MONTH_NAMES[bs.month]} ${bs.year}`;
}

/** Formats a timestamp's clock time using UTC fields, matching the civil-date convention above. */
export function formatUtcTime(date: Date | string): string {
  const d = new Date(date);
  const hours24 = d.getUTCHours();
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minutes = pad(d.getUTCMinutes());
  return `${hours12}:${minutes} ${period}`;
}

/** Descending list of BS years for dropdowns, most recent first. */
export function bsYearOptions(span = 12): number[] {
  const current = todayBs().year;
  const start = Math.max(2000, current - span);
  const years: number[] = [];
  for (let y = current; y >= start; y--) years.push(y);
  return years;
}
