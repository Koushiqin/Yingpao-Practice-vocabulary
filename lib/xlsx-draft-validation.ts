import { importedWordContentKey } from "./word-content";
import { maxWordsPerUnit, type XlsxPreview } from "./xlsx-preview-contract";

export function validateXlsxDraft(units: XlsxPreview["units"]): {
  rowErrors: Map<string, string[]>;
  unitErrors: Map<string, string>;
} {
  const rowErrors = new Map<string, string[]>();
  const unitErrors = new Map<string, string>();
  for (const unit of units) {
    let words = 0;
    const keys = new Set<string>();
    for (const row of unit.rows) {
      const spelling = row.spelling.trim();
      if (spelling) words++;
      if (!row.meaningZh.trim() && !row.meaningEn.trim()) {
        rowErrors.set(row.id, ["请填写中文解释或英文解释。"]);
        continue;
      }
      if (!spelling || row.errors.length || row.examples === null) continue;
      const key = importedWordContentKey(row);
      if (keys.has(key)) rowErrors.set(row.id, ["与同单元其他词条重复，请修改或删除。"]);
      keys.add(key);
    }
    if (words > maxWordsPerUnit) {
      unitErrors.set(unit.id, `「${unit.name}」超过每单元 ${maxWordsPerUnit} 词的上限。`);
    }
  }
  return { rowErrors, unitErrors };
}
