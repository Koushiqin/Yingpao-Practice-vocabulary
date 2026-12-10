export const xlsxHeaders = ["单词", "英式音标", "美式音标", "中文解释", "英文解释", "例句", "例句翻译"] as const;
export const maxWordsPerUnit = 300;

export type XlsxPreviewRow = {
  id: string;
  line: number;
  spelling: string;
  phoneticUk: string;
  phoneticUs: string;
  meaningZh: string;
  meaningEn: string;
  rawExamples: string;
  rawTranslations: string;
  examples: { sentence: string; translation: string }[] | null;
  errors: string[];
};

export type XlsxPreview = {
  previewId: string;
  title: string;
  units: { id: string; name: string; rows: XlsxPreviewRow[] }[];
};

export type XlsxConfirmDraft = {
  previewId: string;
  title: string;
  units: {
    id: string;
    rows: Pick<XlsxPreviewRow, "id" | "spelling" | "phoneticUk" | "phoneticUs" | "meaningZh" | "meaningEn" | "examples">[];
  }[];
};
