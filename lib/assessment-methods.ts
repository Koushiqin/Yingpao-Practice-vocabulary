import { InvalidTeacherTaskError } from "./teacher-task-range";

const methods = ["audio-to-chinese-fill", "audio-to-english-chinese-fill", "choice", "english-to-chinese-fill", "self-assessment"] as const;
export type AssessmentMethod = typeof methods[number];

const singleFill = { kind: "fill", requiresEnglish: false, requiresVersionedMeanings: true } as const;
const capabilities = {
  "audio-to-chinese-fill": singleFill,
  "audio-to-english-chinese-fill": { ...singleFill, requiresEnglish: true },
  choice: { kind: "choice", requiresEnglish: false, requiresVersionedMeanings: false },
  "english-to-chinese-fill": singleFill,
  "self-assessment": { kind: "self-assessment", requiresEnglish: false, requiresVersionedMeanings: false },
} as const satisfies Record<AssessmentMethod, {
  kind: "choice" | "self-assessment" | "fill";
  requiresEnglish: boolean;
  requiresVersionedMeanings: boolean;
}>;

export function assessmentCapabilities<Method extends AssessmentMethod>(method: Method) {
  return capabilities[method];
}

export function isAssessmentMethod(value: unknown): value is AssessmentMethod {
  return methods.some(method => method === value);
}

export function normalizeAssessmentMethods(value: unknown): AssessmentMethod[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.some(method => !isAssessmentMethod(method))) {
    throw new InvalidTeacherTaskError("考核方式必须包含至少一种有效题型。");
  }
  return methods.filter(method => value.includes(method));
}
