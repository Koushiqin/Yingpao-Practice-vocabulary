export const systemBooks = [["sat", "SAT"], ["ielts", "雅思"], ["toefl", "托福"]] as const;

export const samples = [
  { spelling: "predict", meaning: "预测", books: ["sat", "toefl", "demo-custom"] },
  { spelling: "evidence", meaning: "证据", books: ["sat", "ielts"] },
  { spelling: "contrast", meaning: "对比", books: ["sat", "toefl"] },
  { spelling: "sustain", meaning: "维持", books: ["sat", "ielts"] },
  { spelling: "clarify", meaning: "澄清", books: ["ielts", "toefl"] },
  { spelling: "verify", meaning: "核实", books: ["ielts", "toefl"] },
] as const;

export const predictAnnotations = [
  { start: 0, end: 3, kind: "PREFIX", explanation: "预先" },
  { start: 3, end: 7, kind: "ROOT", explanation: "说，源自拉丁语 dīcere" },
] as const;
