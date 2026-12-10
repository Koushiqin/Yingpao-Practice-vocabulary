export type XlsxTiming = (stage: string, milliseconds: number) => void;

export function xlsxTiming() {
  const stages = new Map<string, number>();
  return {
    add: (stage: string, milliseconds: number) => {
      stages.set(stage, (stages.get(stage) ?? 0) + milliseconds);
    },
    headers: () => ({ "Server-Timing": [...stages].map(([stage, duration]) => stage + ";dur=" + duration.toFixed(2)).join(", ") }),
  };
}
