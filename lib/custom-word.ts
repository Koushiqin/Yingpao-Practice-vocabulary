import { randomUUID } from "node:crypto";

export const customWordPrefix = "custom-";

export function newCustomWordId() {
  return customWordPrefix + randomUUID();
}

export function customWordKey(spelling: string, meaning: string) {
  return JSON.stringify([spelling.trim().toLowerCase(), meaning.trim()]);
}
