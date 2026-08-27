/**
 * Classifying raw terminal events.
 *
 * The integration spec is explicit that a `minor` mapping must NOT be copied
 * out of Hikvision's documentation — the code sets vary by firmware, and a
 * wrong mapping silently drops real punches. So the primary classification
 * here is structural, derived from the event itself rather than from a table:
 *
 *   has an employeeNo  -> a credential matched, this is a real person
 *   major 5, no one    -> someone tried and the terminal recognised nobody
 *   anything else      -> the device talking about itself
 *
 * That distinction is the one the dashboard actually needs, and it stays
 * correct on any firmware. The `minor` number is shown raw alongside it so a
 * mapping can be built from observed data later (`npm run minor-codes`).
 */

export type EventKind = "identified" | "unrecognised" | "system";

export interface ClassifiedEvent {
  kind: EventKind;
  label: string;
  hint: string;
}

/** Hikvision's top-level event families. These are stable across firmwares. */
const MAJOR_LABELS: Record<number, string> = {
  1: "Alarm",
  2: "Exception",
  3: "Operation",
  5: "Access control",
};

export function classifyEvent(event: {
  employeeNo?: string | null;
  major: number;
  minor: number;
}): ClassifiedEvent {
  if (event.employeeNo) {
    return {
      kind: "identified",
      label: "Recognised",
      hint: "A credential matched. This event counts towards attendance.",
    };
  }

  if (event.major === 5) {
    return {
      kind: "unrecognised",
      label: "Not recognised",
      hint:
        "Someone presented themselves and the terminal matched no enrolled " +
        "credential, so it could not say who they were. Attendance cannot be " +
        "derived from this event.",
    };
  }

  return {
    kind: "system",
    label: MAJOR_LABELS[event.major] ?? `Major ${event.major}`,
    hint: "A device event — tamper, door state, configuration, or a login. Not attendance.",
  };
}

/**
 * Reasonable words for a verify mode. Unlike the minor codes these are strings
 * the device sends, so there is no guessing involved — an unknown one is
 * passed through as-is rather than mapped to something invented.
 */
export function verifyModeLabel(mode: string | null | undefined): string {
  if (!mode) return "—";
  if (mode === "invalid") return "n/a";
  return mode
    .replace(/([A-Z])/g, " $1")
    .replace(/\bOr\b/g, "or")
    .replace(/\bFp\b/g, "fingerprint")
    .replace(/\bPw\b/g, "PIN")
    .trim()
    .toLowerCase()
    .replace(/^./, (character) => character.toUpperCase());
}
