"use client";

export interface Enrolment {
  onDevice: boolean;
  deviceName: string | null;
  faces: number;
  cards: number;
  fingerprints: number;
  validFrom: string | null;
  validUntil: string | null;
  validEnabled: boolean;
  problem: string | null;
}

const pill =
  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap";

/**
 * Whether this person can actually clock in.
 *
 * Deliberately not a green tick next to a name that happens to exist on the
 * device: "enrolled" and "able to authenticate" are different things, and the
 * gap between them is invisible everywhere else in the app. A person with a
 * UserInfo record and no credentials looks completely normal on every other
 * screen while every tap they make is recorded as an anonymous event.
 */
export function EnrolmentBadge({ enrolment }: { enrolment: Enrolment }) {
  const credentials = enrolment.faces + enrolment.cards + enrolment.fingerprints;

  if (enrolment.problem) {
    return (
      <span
        className={`${pill} bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200`}
        title={enrolment.problem}
      >
        <span aria-hidden>!</span>
        {enrolment.onDevice ? "Cannot clock in" : "Not on device"}
      </span>
    );
  }

  return (
    <span
      className={`${pill} bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200`}
      title={`${credentials} credential${credentials === 1 ? "" : "s"} enrolled`}
    >
      Ready
    </span>
  );
}

/** The individual credentials, so it is obvious what a person is missing. */
export function CredentialCounts({ enrolment }: { enrolment: Enrolment }) {
  const items: [string, number][] = [
    ["Face", enrolment.faces],
    ["Card", enrolment.cards],
    ["Finger", enrolment.fingerprints],
  ];

  return (
    <span className="flex flex-wrap gap-1">
      {items.map(([label, count]) => (
        <span
          key={label}
          className={
            count > 0
              ? `${pill} bg-black/[.06] text-zinc-700 dark:bg-white/[.1] dark:text-zinc-200`
              : `${pill} bg-transparent text-zinc-400 line-through dark:text-zinc-600`
          }
        >
          {label}
          {count > 1 ? ` ×${count}` : ""}
        </span>
      ))}
    </span>
  );
}
