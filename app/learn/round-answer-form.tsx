"use client";

import { useEffect, useRef, useState } from "react";
import { fillAnswerMaxLength, type FillSubmission, type PendingGradingCard } from "../../lib/learn-rounds-contract";

type Props = {
  pendingGrading?: PendingGradingCard;
  disabled: boolean;
  requireEnglish: boolean;
  submit: (answers: Pick<FillSubmission, "answerZh" | "answerEn">) => void;
  retry: () => void;
  reread: () => void;
};

export function RoundAudioControl({ audioUrl, disabled, onFailure }: {
  audioUrl: string; disabled?: boolean; onFailure?: () => void;
}) {
  const player = useRef<HTMLAudioElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const reported = useRef(true);
  const [played, setPlayed] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => {
    clearTimeout(timer.current);
    reported.current = true;
  }, []);

  function playbackFailed() {
    if (reported.current) return;
    reported.current = true;
    clearTimeout(timer.current);
    player.current?.pause();
    setFailed(true);
    onFailure?.();
  }

  function play() {
    const audio = player.current;
    if (!audio) return;
    clearTimeout(timer.current);
    reported.current = true;
    audio.load();
    reported.current = false;
    setPlayed(true);
    setFailed(false);
    timer.current = setTimeout(playbackFailed, 8_000);
    void audio.play().catch(error => {
      if (error?.name !== "AbortError") playbackFailed();
    });
  }

  return (
    <>
      <audio ref={player} src={audioUrl} preload="none" aria-hidden="true"
        onError={playbackFailed} onPlaying={() => clearTimeout(timer.current)} />
      <button type="button" disabled={disabled} onClick={play}>{played ? "重播音频" : "播放音频"}</button>
      {failed && <p role="status">暂时无法播放，请重播</p>}
    </>
  );
}

export function RoundAnswerForm({ pendingGrading, disabled, requireEnglish, submit, retry, reread }: Props) {
  const [answerZh, setAnswerZh] = useState("");
  const [answerEn, setAnswerEn] = useState("");
  const canSubmit = !disabled && !!answerZh.trim() && (!requireEnglish || !!answerEn.trim());
  return (
    <form onSubmit={event => {
      event.preventDefault();
      if (canSubmit && !pendingGrading) submit(requireEnglish ? { answerZh, answerEn } : { answerZh });
    }}>
      {requireEnglish && (
        <label>
          英文拼写
          <input name="answerEn" lang="en" autoComplete="off" spellCheck={false} required maxLength={fillAnswerMaxLength}
            value={pendingGrading?.answerEn ?? answerEn}
            readOnly={!!pendingGrading} disabled={disabled} onChange={event => setAnswerEn(event.target.value)} />
        </label>
      )}
      <label>
        中文释义
        <input name="answerZh" lang="zh" autoComplete="off" required maxLength={fillAnswerMaxLength}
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
        ) : <button className="button" type="submit" disabled={!canSubmit}>提交答案</button>}
      </div>
    </form>
  );
}
