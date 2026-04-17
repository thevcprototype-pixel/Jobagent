/**
 * Backend SQLite columns default to CURRENT_TIMESTAMP, which writes UTC as
 * `YYYY-MM-DD HH:MM:SS` with no `Z` marker. Browsers treat that bare format
 * as local time per spec, so a UTC timestamp ends up displayed as if it were
 * already local — wrong by N hours.
 *
 * `parseServerDate` normalises any server-supplied date string into a real
 * Date in UTC. The `format*` helpers then render it in the browser's locale
 * and timezone, so users see correct local time wherever they are.
 */

const ISO_TZ = /(?:Z|[+-]\d{2}:?\d{2})$/;

export function parseServerDate(input: string | number | Date | null | undefined): Date | null {
  if (input == null || input === "") return null;
  if (input instanceof Date) return input;
  if (typeof input === "number") return new Date(input);

  let s = input.trim();
  // SQLite-style "2026-04-17 13:44:30" → "2026-04-17T13:44:30Z"
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) && !ISO_TZ.test(s)) {
    s = s.replace(" ", "T") + "Z";
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s) && !ISO_TZ.test(s)) {
    // ISO-shaped but missing zone marker — assume UTC
    s = s + "Z";
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export function formatTime(input: string | Date | null | undefined): string {
  const d = parseServerDate(input);
  return d ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";
}

export function formatTimeWithSeconds(input: string | Date | null | undefined): string {
  const d = parseServerDate(input);
  return d
    ? d.toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "";
}

export function formatDate(input: string | Date | null | undefined): string {
  const d = parseServerDate(input);
  return d ? d.toLocaleDateString() : "";
}

export function formatDateTime(input: string | Date | null | undefined): string {
  const d = parseServerDate(input);
  return d ? d.toLocaleString() : "";
}

export function formatDateShort(input: string | Date | null | undefined): string {
  const d = parseServerDate(input);
  return d
    ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : "";
}
