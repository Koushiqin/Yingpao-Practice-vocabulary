export type ImportStatus = "ready" | "imported" | "duplicate" | "invalid";
export type ImportRow = {
  line: number;
  spelling: string;
  meaning: string;
  status: ImportStatus;
  sameSpelling: boolean;
  message?: string;
};
export type ImportReport = {
  bookId: string | null;
  counts: Record<ImportStatus, number>;
  rows: ImportRow[];
};
export type ImportPreview = ImportReport & { confirmationId: string };
export type ImportTarget = { bookId: string } | { title: string };
export const csvHeader = "word,meaning";
