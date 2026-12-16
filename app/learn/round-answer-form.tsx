"use client";

import { useState } from "react";
import type { PendingGradingCard } from "../../lib/learn-rounds-contract";

type Props = {
  pendingGrading?: PendingGradingCard;
  disabled: boolean;
  submit: (answerZh: string) => void;
  retry: () => void;
  reread: () => void;
};

export function RoundAnswerForm({ pendingGrading, disabled, submit, retry, reread }: Props) {
  const [answerZh, setAnswerZh] = useState("");
  return (
    <form onSubmit={event => {
      event.preventDefault();
      if (!disabled && !pendingGrading && answerZh.trim()) submit(answerZh);
    }}>
      <label>
        中文释义
        <input name="answerZh" lang="zh" autoComplete="off" required
          value={pendingGrading?.answerZh ?? answerZh}
          readOnly={!!pendingGrading} disabled={disabled} onChange={event => setAnswerZh(event.target.value)} />
      </label>
      <div className="study-actions">
        {pendingGrading?.status === "retry" ? (
          <>
            <p role="status">暂时无法判分，请重试</p>
            <button className="button" type="button" disabled={disabled} onClick={retry}>重试判分</button>
          </>
        ) : pendingGrading?.status === "grading" ? (
          <>
            <p role="status">正在判分</p>
            <button type="button" disabled={disabled} onClick={reread}>重新读取进度</button>
          </>
        ) : <button className="button" type="submit" disabled={disabled || !answerZh.trim()}>提交答案</button>}
      </div>
    </form>
  );
}
