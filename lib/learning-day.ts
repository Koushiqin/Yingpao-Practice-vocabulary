export const shanghaiTimeZone = "Asia/Shanghai";

export function learningDay(
  now = new Date(),
  offset = 0,
  timeZone = process.env.VOCAB_IDENTITY_MODE === "host" ? shanghaiTimeZone
    : process.env.VOCAB_LEARNING_TIME_ZONE || shanghaiTimeZone,
): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const date = new Date(Date.UTC(
    Number(parts.find(({ type }) => type === "year")?.value),
    Number(parts.find(({ type }) => type === "month")?.value) - 1,
    Number(parts.find(({ type }) => type === "day")?.value) + offset,
  ));
  return date.toISOString().slice(0, 10);
}
