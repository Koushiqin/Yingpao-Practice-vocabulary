import { AsyncLocalStorage } from "node:async_hooks";

export type ChineseGradeInput = { word: string; acceptedMeaningsZh: string[]; studentAnswerZh: string };
export type ChineseGradeResult = { kind: "graded"; correct: boolean } | { kind: "call-failure" | "invalid-response" };
type ChineseGrader = (input: ChineseGradeInput) => unknown | Promise<unknown>;

const graders = new AsyncLocalStorage<ChineseGrader>();

export function withChineseGrader<T>(grader: ChineseGrader, work: () => T): T {
  return graders.run(grader, work);
}

// The local simulator only knows the bank fixture used in the specification.
function mockGrading({ word, acceptedMeaningsZh, studentAnswerZh }: ChineseGradeInput) {
  if (word !== "bank") throw new Error("No simulated verdict for this word");
  const senses = [
    ["银行", "金融机构", "办理存贷款的金融机构", "办理存贷款业务的金融机构"],
    ["河岸", "河边", "河流的岸边"],
  ];
  return { correct: senses.some(aliases => aliases.includes(studentAnswerZh.trim())
    && (!acceptedMeaningsZh.length || acceptedMeaningsZh.some(reference => aliases.includes(reference)))) };
}

export async function gradeChinese(input: ChineseGradeInput): Promise<ChineseGradeResult> {
  let output: unknown;
  try {
    output = await (graders.getStore() ?? mockGrading)(input);
  } catch {
    return { kind: "call-failure" };
  }
  if (!output || typeof output !== "object" || !Object.hasOwn(output, "correct")
    || !("correct" in output) || typeof output.correct !== "boolean") return { kind: "invalid-response" };
  return { kind: "graded", correct: output.correct };
}
