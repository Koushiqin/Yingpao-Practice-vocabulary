import type { XlsxPreviewRow } from "./xlsx-preview-contract";

function exampleGroups(text: string): string[] {
  return text.trim().replace(/\r\n?/g, "\n").split(/\n(?:[^\S\n]*\n)+/)
    .map(group => group.trim()).filter(Boolean);
}

export function pairXlsxExamples(rawExamples: string, rawTranslations: string): XlsxPreviewRow["examples"] {
  const sentences = exampleGroups(rawExamples);
  const translations = exampleGroups(rawTranslations);
  if (translations.length > 0 && translations.length !== sentences.length) return null;
  return sentences.map((sentence, index) => ({
    sentence,
    translation: translations[index] === "-" ? "" : translations[index] ?? "",
  }));
}
