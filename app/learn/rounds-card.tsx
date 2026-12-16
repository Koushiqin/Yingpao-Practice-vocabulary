"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  parseQuestionRecovery, type FillQuestionAction, type LearnRoundAction, type LearnRoundResponse, type LearnRoundState,
  type QuestionRecovery, type RoundAnsweredQuestion, type RoundAnswerFeedback, type RoundStudyCard,
} from "../../lib/learn-rounds-contract";
import type { AnswerInput, QuestionRef, RevealedAnswer } from "../../lib/learning-contract";
import { routes } from "../../lib/routes";
import { postStudy, StudyRequestError } from "../../lib/study-client";
import { LearningCard } from "./learning-card";
import { RoundAnswerForm, RoundAudioControl } from "./round-answer-form";

const annotationNames = { PREFIX: "前缀", ROOT: "词根", SUFFIX: "后缀" };

function Explanation({ meaning, explanation }: RevealedAnswer) {
  return (
    <>
      {explanation?.meaningZh && <p>中文解释：{explanation.meaningZh}</p>}
      {explanation?.meaningEn && <p>英文解释：<span lang="en">{explanation.meaningEn}</span></p>}
      {!explanation?.meaningZh && !explanation?.meaningEn && !!meaning.trim() && <p>{meaning}</p>}
      {!!explanation?.examples.length && (
        <ol aria-label="例句">
          {explanation.examples.map(({ sentence, translation }, index) => (
            <li key={index}>
              <p lang="en">{sentence}</p>
              {translation && <p>{translation}</p>}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function StudyContent({ card }: { card: RoundStudyCard }) {
  return (
    <>
      <div>
        <h2 className="study-spelling" lang="en">{card.spelling}</h2>
        {(card.phoneticUk || card.phoneticUs) && (
          <p aria-label="音标">
            {card.phoneticUk && <span>英式 {card.phoneticUk}</span>}
            {card.phoneticUk && card.phoneticUs && " · "}
            {card.phoneticUs && <span>美式 {card.phoneticUs}</span>}
          </p>
        )}
      </div>
      <Explanation {...card} />
      {!!card.annotations.length && (
        <section aria-label="词根词缀">
          <h3>词根词缀</h3>
          <dl className="study-annotations">
            {card.annotations.map(({ start, end, kind, explanation }) => (
              <div key={`${start}-${end}`}>
                <dt>{annotationNames[kind]} <span lang="en">{card.spelling.slice(start, end)}</span></dt>
                <dd>{explanation}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  );
}

function feedbackForRound(state?: LearnRoundState, feedback?: RoundAnswerFeedback) {
  return state && "round" in state && feedback?.sessionId === state.sessionId && feedback.round === state.round
    ? feedback : undefined;
}

function sameQuestion(left: QuestionRef, right: QuestionRef) {
  return left.questionId === right.questionId && left.submissionId === right.submissionId;
}

function readRecovery(key: string) {
  try {
    return parseQuestionRecovery(JSON.parse(sessionStorage.getItem(key) ?? "null"));
  } catch {
    return null;
  }
}

function saveRecovery(key: string, recovery: QuestionRecovery | null) {
  try {
    if (recovery) sessionStorage.setItem(key, JSON.stringify(recovery));
    else sessionStorage.removeItem(key);
  } catch {
    // Same-page recovery also has an in-memory copy when storage is unavailable.
  }
}

export function RoundsCard({ endpoint, legacyEndpoint, demo }: { endpoint: string; legacyEndpoint: string; demo: boolean }) {
  const router = useRouter();
  const [{ state, feedback }, setView] = useState<{ state?: LearnRoundState; feedback?: RoundAnswerFeedback }>({});
  const [pending, setPending] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef<Promise<boolean> | null>(null);
  const leavingPage = useRef(false);
  const recoveryContext = useRef<QuestionRecovery | null>(null);

  const send = useCallback((input: LearnRoundAction, submittedCard?: RoundAnsweredQuestion) => {
    if (inFlight.current || leavingPage.current) return;
    setError("");
    setPending(true);
    const recoveryKey = `vocabulary:question-recovery:${endpoint}`;
    const recovery = input.action === "resume" ? recoveryContext.current ?? readRecovery(recoveryKey) : null;
    const request: LearnRoundAction = recovery ? { action: "recover-question", ...recovery } : input;
    inFlight.current = postStudy<LearnRoundResponse>(endpoint, request).then(async data => {
      if (data.phase === "replayed-answer" && !data.state) {
        setView(current => ({
          ...current,
          feedback: feedbackForRound(current.state, data.answerFeedback) ?? current.feedback,
        }));
      }
      const nextState = data.phase === "replayed-answer"
        ? data.state ?? await postStudy<LearnRoundState>(endpoint, { action: "resume" })
        : data;
      const nextRecovery = nextState.phase === "question-unavailable" ? nextState.questionRecovery : undefined;
      if (nextRecovery || recovery) {
        recoveryContext.current = nextRecovery ?? null;
        saveRecovery(recoveryKey, recoveryContext.current);
      }
      setView(current => {
        const { answeredQuestion, answerFeedback } = data;
        const clearFeedback = !answerFeedback && answeredQuestion && submittedCard
          && (request.action === "answer" || request.action === "self-assess")
          && sameQuestion(answeredQuestion, request) && sameQuestion(answeredQuestion, submittedCard)
          && answeredQuestion.sessionId === submittedCard.sessionId && answeredQuestion.round === submittedCard.round
          && current.state?.phase === "test" && sameQuestion(current.state.card, submittedCard)
          && feedbackForRound(current.state, current.feedback)
          && current.feedback?.sessionId === answeredQuestion.sessionId && current.feedback.round === answeredQuestion.round;
        return {
          state: nextState,
          feedback: feedbackForRound(nextState, answerFeedback)
            ?? (clearFeedback ? undefined : feedbackForRound(nextState, current.feedback)),
        };
      });
      return true;
    }).catch(failure => {
      if (recovery && failure instanceof StudyRequestError
        && (failure.status === 401 || failure.code === "question-recovery-expired")) {
        recoveryContext.current = null;
        saveRecovery(recoveryKey, null);
        setView({});
      }
      setError(failure instanceof Error ? failure.message : "学习请求失败，请重试。");
      return false;
    }).finally(() => {
      inFlight.current = null;
      setPending(false);
    });
  }, [endpoint]);

  useEffect(() => { send({ action: "resume" }); }, [send]);

  async function saveAndReturn() {
    if (leavingPage.current) return;
    leavingPage.current = true;
    setLeaving(true);
    if (!inFlight.current || await inFlight.current) {
      router.push(routes.home);
    } else {
      leavingPage.current = false;
      setLeaving(false);
    }
  }

  function submitAnswer(input: AnswerInput | FillQuestionAction) {
    if (state?.phase !== "test") return;
    const { sessionId, round, card: { questionId, submissionId } } = state;
    send(input, { sessionId, round, questionId, submissionId });
  }

  if (state?.phase === "legacy") {
    return <LearningCard key={state.sessionId} endpoint={legacyEndpoint} legacy={{
      sessionId: state.sessionId,
      resumeRounds: () => {
        setView({});
        send({ action: "resume" });
      },
    }} />;
  }

  const disabled = pending || leaving;
  const active = state && state.phase !== "empty" ? state : null;
  const cursor = active && { sessionId: active.sessionId, round: active.round, revision: active.revision };
  const ref = state?.phase === "test" ? { questionId: state.card.questionId, submissionId: state.card.submissionId } : null;
  const plan = state?.dailyPlan;
  const showPlanResult = state?.phase === "empty" || state?.phase === "complete";
  const unplannedDemo = demo && plan?.status === "no-plan";
  const rereadQuestion = state?.phase === "question-unavailable" && !!state.questionRecovery;

  return (
    <section className="book-card study-sheet" aria-busy={pending} data-session-id={active?.sessionId}>
      {active && (
        <p className="study-progress">
          <span>第 {active.round} 轮</span><span>本组已通过 {active.completed} / {active.total}</span>
          <span>今日已学 {active.todayLearned}</span>
        </p>
      )}
      {plan && plan.autonomousGoal !== null && (
        <p>每日新词目标 <strong>{plan.autonomousPassed} / {plan.autonomousGoal}</strong> 个词</p>
      )}
      <div className="study-step">
        {feedback && <p role="status">第 {feedback.position} 题：{feedback.correct ? "通过" : "未通过"}</p>}
        {!state && pending && <p role="status">正在载入学习进度…</p>}
        {showPlanResult && plan?.status === "complete" && <h2>今日学习完成</h2>}
        {showPlanResult && plan?.status === "no-plan" && !unplannedDemo && <h2>今日无学习计划</h2>}
        {showPlanResult && plan?.status === "insufficient" && <h2>自主词不足</h2>}
        {state?.phase === "empty" && (unplannedDemo || plan?.status === "pending") && <h2>暂无待学新词</h2>}
        {showPlanResult && plan?.canContinueAutonomous && !unplannedDemo && (
          <button type="button" className="button" disabled={disabled}
            onClick={() => send(cursor ? { action: "continue-autonomous", ...cursor } : { action: "continue-autonomous" })}>
            继续自主学习
          </button>
        )}
        {state?.phase === "study" && cursor && (
          <>
            <p>学习 {state.position} / {state.roundTotal}</p>
            <StudyContent card={state.card} />
            {state.card.audioUrl && <RoundAudioControl key={state.card.audioUrl} audioUrl={state.card.audioUrl} disabled={disabled} />}
            <div className="study-actions">
              <button type="button" disabled={disabled || !state.previousItemId}
                onClick={() => state.previousItemId && send({ action: "visit", ...cursor, itemId: state.previousItemId })}>上一个</button>
              <button type="button" disabled={disabled || !state.nextItemId}
                onClick={() => state.nextItemId && send({ action: "visit", ...cursor, itemId: state.nextItemId })}>下一个</button>
              <button type="button" className="button" disabled={disabled || !state.canStartTest}
                onClick={() => send({ action: "start-test", ...cursor })}>开始测试</button>
            </div>
          </>
        )}
        {state?.phase === "test" && ref && (
          <>
            <p>测试 {state.position} / {state.roundTotal}</p>
            {"audioUrl" in state.card ? (
              <RoundAudioControl key={state.card.audioUrl} audioUrl={state.card.audioUrl} disabled={disabled}
                onFailure={() => send({ action: "check-question-audio", ...ref })} />
            ) : <h2 className="study-spelling" lang="en">{state.card.spelling}</h2>}
            {state.card.mode === "choice" ? (
              <div className="study-options" role="group" aria-label="选择释义">
                {state.card.options.map(answer => (
                  <button type="button" className="study-option" disabled={disabled} key={answer}
                    onClick={() => submitAnswer({ action: "answer", ...ref, answer })}>{answer}</button>
                ))}
              </div>
            ) : (state.card.mode === "english-to-chinese-fill" || "audioUrl" in state.card) ? (
              <RoundAnswerForm key={ref.questionId} pendingGrading={state.card.pendingGrading} disabled={disabled}
                requireEnglish={state.card.mode === "audio-to-english-chinese-fill"}
                submit={answers => submitAnswer({ action: "fill-answer", ...ref, ...answers })}
                retry={() => submitAnswer({ action: "retry-grading", ...ref })}
                reread={() => send({ action: "resume" })} />
            ) : state.card.meaning === undefined ? (
              <button type="button" className="button" disabled={disabled}
                onClick={() => send({ action: "reveal", ...ref })}>揭晓释义</button>
            ) : (
              <>
                <Explanation meaning={state.card.meaning} explanation={state.card.explanation} />
                <div className="study-actions">
                  <button type="button" className="button" disabled={disabled}
                    onClick={() => submitAnswer({ action: "self-assess", ...ref, passed: true })}>想起来了</button>
                  <button type="button" disabled={disabled}
                    onClick={() => submitAnswer({ action: "self-assess", ...ref, passed: false })}>没想起来</button>
                </div>
              </>
            )}
          </>
        )}
        {state?.phase === "question-unavailable" && cursor && (
          <div className="notice">
            <p>测试 {state.position} / {state.roundTotal}</p>
            <p role="status">{state.canRetry ? "暂时无法出题，请重试。" : "暂时无法出题，请稍后继续"}</p>
            {(!rereadQuestion || !error) && (
              <button type="button" disabled={disabled} onClick={() => send(state.canRetry
                ? { action: "retry-question", ...cursor, roundQuestionId: state.roundQuestionId }
                : { action: "resume" })}>{state.canRetry ? "重试" : rereadQuestion ? "重新读取进度" : "稍后继续"}</button>
            )}
          </div>
        )}
        {state?.phase === "mistakes" && cursor && (
          <>
            <h2>错词汇总</h2>
            {state.mistakes.map(({ wordId, spelling, ...explanation }) => (
              <section key={wordId}>
                <h3 lang="en">{spelling}</h3>
                <Explanation {...explanation} />
              </section>
            ))}
            <button type="button" className="button" disabled={disabled}
              onClick={() => send({ action: "continue", ...cursor })}>继续学习</button>
          </>
        )}
        {state?.phase === "complete" && cursor && (
          <>
            <h2>本组完成</h2>
            {(plan?.status === "pending" || unplannedDemo) && (
              <button type="button" className="button" disabled={disabled}
                onClick={() => send({ action: "next-group", ...cursor })}>再学一组</button>
            )}
          </>
        )}
        {error && (
          <div className="notice">
            <p role="alert">{error}</p>
            <button type="button" disabled={disabled} onClick={() => send({ action: "resume" })}>重新读取进度</button>
          </div>
        )}
        {active && state?.phase !== "complete"
          ? <button type="button" disabled={leaving} onClick={() => void saveAndReturn()}>保存进度并返回</button>
          : <Link href={routes.home}>返回首页</Link>}
      </div>
    </section>
  );
}
