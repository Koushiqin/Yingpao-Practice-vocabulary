export type WordContent = {
  spelling: string;
  phoneticUk?: string | null;
  phoneticUs?: string | null;
  meaning?: string | null;
  meaningZh?: string | null;
  meaningEn?: string | null;
  examples?: unknown;
};

export function normalizedContent(word: WordContent) {
  const examples = Array.isArray(word.examples) ? word.examples.flatMap((example: unknown) => {
    if (!example || typeof example !== "object" || !("sentence" in example) || typeof example.sentence !== "string") return [];
    const sentence = example.sentence.trim();
    const translation = "translation" in example && typeof example.translation === "string" ? example.translation.trim() : "";
    return sentence ? [[sentence, translation === "-" ? "" : translation]] : [];
  }) : [];
  const meaningZh = word.meaningZh?.trim() ?? "";
  const meaningEn = word.meaningEn?.trim() ?? "";
  return {
    spelling: word.spelling.trim().toLowerCase(),
    phoneticUk: word.phoneticUk?.trim() ?? "",
    phoneticUs: word.phoneticUs?.trim() ?? "",
    meaningZh,
    meaningEn,
    legacyMeaning: meaningZh || meaningEn ? "" : word.meaning?.trim() ?? "",
    examples,
  };
}

export function importedWordContentKey(word: WordContent): string {
  return JSON.stringify(normalizedContent(word));
}
