import { randomUUID } from "node:crypto";
import { normalizedContent, type WordContent } from "./word-content";

export { importedWordContentKey } from "./word-content";

export const customWordPrefix = "custom-";

export function newCustomWordId() {
  return customWordPrefix + randomUUID();
}

export const wordContentFields = {
  spelling: true,
  phoneticUk: true,
  phoneticUs: true,
  meaning: true,
  meaningZh: true,
  meaningEn: true,
  examples: true,
} as const;

export function sameWordContent(left: WordContent, right: WordContent) {
  const a = normalizedContent(left);
  const b = normalizedContent(right);
  if (JSON.stringify(a) === JSON.stringify(b)) return true;

  // A generic legacy meaning can match either language when no other content differs.
  function matchesLegacy(legacy: typeof a, classified: typeof a) {
    return legacy.legacyMeaning !== "" && classified.legacyMeaning === ""
      && legacy.spelling === classified.spelling
      && !legacy.phoneticUk && !legacy.phoneticUs && legacy.examples.length === 0
      && !classified.phoneticUk && !classified.phoneticUs && classified.examples.length === 0
      && !(classified.meaningZh && classified.meaningEn)
      && legacy.legacyMeaning === (classified.meaningZh || classified.meaningEn);
  }
  return matchesLegacy(a, b) || matchesLegacy(b, a);
}
