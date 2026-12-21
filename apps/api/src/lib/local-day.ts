export type LocalDateParts = { year: number; month: number; day: number };

function dateTimeParts(value: Date, timeZone: string): LocalDateParts & { hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const fields = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]));
  return {
    year: fields.year,
    month: fields.month,
    day: fields.day,
    hour: fields.hour,
    minute: fields.minute,
    second: fields.second,
  };
}

export function resolveTimeZone(value: unknown): string | null {
  if (value === undefined) return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (typeof value !== "string" || value.length < 1 || value.length > 64) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return value;
  } catch {
    return null;
  }
}

function localMidnight(parts: LocalDateParts, timeZone: string): Date {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day);
  let candidate = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const actual = dateTimeParts(new Date(candidate), timeZone);
    const represented = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    const correction = target - represented;
    candidate += correction;
    if (correction === 0) break;
  }
  return new Date(candidate);
}

export function localDateKey(value: Date, timeZone: string): string {
  const parts = dateTimeParts(value, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function localDayWindow(now: Date, days: number, timeZone: string) {
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new RangeError("Day range must be an integer from 1 to 366.");
  const today = dateTimeParts(now, timeZone);
  const startUtc = new Date(Date.UTC(today.year, today.month - 1, today.day - (days - 1)));
  const nextUtc = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  const dayKeys = Array.from({ length: days }, (_, index) => {
    const date = new Date(Date.UTC(startUtc.getUTCFullYear(), startUtc.getUTCMonth(), startUtc.getUTCDate() + index));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  });
  return {
    start: localMidnight({ year: startUtc.getUTCFullYear(), month: startUtc.getUTCMonth() + 1, day: startUtc.getUTCDate() }, timeZone),
    end: localMidnight({ year: nextUtc.getUTCFullYear(), month: nextUtc.getUTCMonth() + 1, day: nextUtc.getUTCDate() }, timeZone),
    dayKeys,
  };
}
