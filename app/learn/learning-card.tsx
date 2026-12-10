"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnswerInput, AnswerResult, LearningState, RevealedAnswer, StudyCard, StudyExplanation } from "../../lib/learning-contract";
import { reviewEmptyMessage } from "../../lib/learning-contract";
import { routes } from "../../lib/routes";
import { postStudy } from "../../lib/study-client";

const kindNames = { PREFIX: "前缀", ROOT: "词根", SUFFIX: "后缀" };

function Spelling({ spelling, annotations }: Pick<StudyCard, "spelling" | "annotations">) {
  let end = 0;
  const fragments = annotations.map((annotation) => {
    const prefix = spelling.slice(end, annotation.start);
    end = annotation.end;
    return (
      <span key={annotation.start}>
        {prefix}
        <mark>{spelling.slice(annotation.start, annotation.end)}</mark>
      </span>
    );
  });
  return <h2 className="study-spelling" lang="en">{fragments}{spelling.slice(end)}</h2>;
}

function Pronunciation({ phoneticUk, phoneticUs }: Pick<StudyCard, "phoneticUk" | "phoneticUs">) {
  if (!phoneticUk && !phoneticUs) return null;
  return (
    <p>
      {phoneticUk && <span>英式 {phoneticUk}</span>}
      {phoneticUk && phoneticUs && " · "}
      {phoneticUs && <span>美式 {phoneticUs}</span>}
    </p>
  );
}

function Explanation({ meaning, explanation }: { meaning: string; explanation?: StudyExplanation }) {
  return (
    <>
      {explanation?.meaningZh && <p>中文解释：{explanation.meaningZh}</p>}
      {explanation?.meaningEn && <p>英文解释：<span lang="en">{explanation.meaningEn}</span></p>}
      {!explanation?.meaningZh && !explanation?.meaningEn && <p className="study-meaning">{meaning}</p>}
      {!!explanation?.examples.length && (
        <ol aria-label="例句">
          {explanation.examples.map(({ sentence, translation }, index) => (
            <li key={index}>
              <span lang="en">{sentence}</span>
              {translation && <p>{translation}</p>}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

type LearningCardProps = { endpoint: string } & (
  | { sessionsEndpoint: string; review: true; legacy?: never }
  | { sessionsEndpoint?: never; review?: false; legacy: { sessionId: string; resumeRounds: () => void } }
);

export function LearningCard({ endpoint, sessionsEndpoint, review = false, legacy }: LearningCardProps) {
  const router = useRouter();
  const legacySessionId = legacy?.sessionId;
  const [state, setState] = useState<LearningState | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  const [ended, setEnded] = useState(false);
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const data = await postStudy<LearningState>(endpoint, legacySessionId
        ? { action: "resume-legacy", sessionId: legacySessionId }
        : { action: "start" });
      setState(data);
      setEnded(false);
      setTesting(false);
      setResult(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "载入失败，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [endpoint, legacySessionId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (result) feedback.current?.focus();
    else heading.current?.focus();
  }, [result, testing, review, state?.card?.questionId, state?.card?.meaning]);

  async function submit(input: AnswerInput) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      setResult(await postStudy<AnswerResult>(endpoint, input));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "提交失败，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function reveal(card: Extract<StudyCard, { mode: "self-assessment" }>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const answer = await postStudy<RevealedAnswer>(endpoint, {
        action: "reveal", questionId: card.questionId, submissionId: card.submissionId,
      });
      setState((current) => current?.card?.questionId === card.questionId
        ? { ...current, card: { ...card, ...answer } } : current);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "揭晓失败，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function endGroup(sessionId: string) {
    if (busy.current || !sessionsEndpoint) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await postStudy(sessionsEndpoint, { action: "end", kind: review ? "REVIEW" : "LEARN", sessionId });
      setState(null);
      setResult(null);
      setTesting(false);
      setEnded(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "结束学习组失败，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const card = state?.card;
  const sessionId = state?.sessionId;
  return (
    <section className="study-sheet book-card" aria-label={review ? "到期复习" : "新词学习"}>
      {state && (
        <p className="study-progress">
          {state.total > 0 && <span>本组已完成 {result?.completed ?? state.completed}/{state.total}</span>}
          {!review && <span>今日已学 <strong>{result?.todayLearned ?? state.todayLearned}</strong> 个词</span>}
        </p>
      )}
      {error && (
        <div className="notice" role="alert">
          <p>{error}</p>
          <button className="study-option" type="button" disabled={pending} onClick={legacy?.resumeRounds ?? load}>
            {legacy ? "重新读取学习进度" : "重新载入题目"}
          </button>
        </div>
      )}
      {!state && !ended && pending && <p role="status">正在载入词卡…</p>}
      {ended && (
        <div className="study-step">
          <h2 role="status">本组已结束</h2>
          <div className="study-actions">
            <button className="button" type="button" disabled={pending} onClick={load}>开始下一组</button>
            <Link href={routes.home} prefetch={false}>返回首页</Link>
          </div>
        </div>
      )}
      {state && !card && (
        <div className="study-step">
          <h2>{review ? reviewEmptyMessage(state.reviewComplete === true) : "暂无待学新词"}</h2>
          {review ? <Link href={routes.learn}>学新词</Link> : <Link href={routes.books}>查看词书</Link>}
        </div>
      )}
      {card && result && (
        <div className="study-step">
          <div className="notice" role="status" tabIndex={-1} ref={feedback}>
            <h2>{card.mode === "self-assessment"
              ? (result.correct ? "自评通过" : "自评未通过")
              : (result.correct ? "回答正确" : "回答错误")}</h2>
            <p lang="en">{card.spelling}</p>
            <Pronunciation phoneticUk={card.phoneticUk} phoneticUs={card.phoneticUs} />
            <Explanation meaning={result.meaning} explanation={result.explanation} />
            {result.correct ? (
              result.dueOn ? <p>下次复习：<time dateTime={result.dueOn}>{result.dueOn}</time></p>
                : <p>已完成复习计划。</p>
            ) : <p>本组稍后会再次测试这个词。</p>}
          </div>
          <div className="study-actions">
            <button className="button" type="button" disabled={pending} onClick={result.finished && legacy ? legacy.resumeRounds : load}>
              {result.finished ? (review ? "继续复习" : "再学一组") : "继续本组"}
            </button>
            {review && <Link href={routes.home} prefetch={false}>返回首页</Link>}
          </div>
        </div>
      )}
      {card?.mode === "self-assessment" && !result && (
        <div className="study-step">
          <h2 ref={heading} tabIndex={-1} className="study-spelling" lang="en">{card.spelling}</h2>
          <Pronunciation phoneticUk={card.phoneticUk} phoneticUs={card.phoneticUs} />
          {card.meaning === null ? (
            <>
              <p>先回忆这个词的释义。</p>
              <button className="button" type="button" disabled={pending} onClick={() => reveal(card)}>揭晓释义</button>
            </>
          ) : (
            <>
              <div role="status"><Explanation meaning={card.meaning} explanation={card.explanation} /></div>
              <p>你刚才想起释义了吗？</p>
              <div className="study-actions">
                <button className="button" type="button" disabled={pending} onClick={() => submit({
                  action: "self-assess", questionId: card.questionId, submissionId: card.submissionId, passed: true,
                })}>想起来了</button>
                <button className="study-option" type="button" disabled={pending} onClick={() => submit({
                  action: "self-assess", questionId: card.questionId, submissionId: card.submissionId, passed: false,
                })}>没想起来</button>
              </div>
            </>
          )}
        </div>
      )}
      {card?.mode === "choice" && !result && ((testing || review) ? (
        <div className="study-step">
          <h2 ref={heading} tabIndex={-1} className="study-spelling" lang="en">{card.spelling}</h2>
          <Pronunciation phoneticUk={card.phoneticUk} phoneticUs={card.phoneticUs} />
          <p id="study-prompt">选择正确的释义</p>
          <ul className="study-options" aria-labelledby="study-prompt">
            {card.options.map((option) => (
              <li key={option}>
                <button className="study-option" type="button" disabled={pending} onClick={() => submit({
                  action: "answer", questionId: card.questionId, submissionId: card.submissionId, answer: option,
                })}>
                  {option}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="study-step">
          <Spelling spelling={card.spelling} annotations={card.annotations} />
          <Pronunciation phoneticUk={card.phoneticUk} phoneticUs={card.phoneticUs} />
          <p className="study-meaning">{card.meaning}</p>
          {card.annotations.length > 0 && (
            <dl className="study-annotations">
              {card.annotations.map(({ start, end, kind, explanation }) => (
                <div key={start}>
                  <dt><span lang="en">{card.spelling.slice(start, end)}</span> · {kindNames[kind]}</dt>
                  <dd>{explanation}</dd>
                </div>
              ))}
            </dl>
          )}
          <button className="button" type="button" disabled={pending} onClick={() => setTesting(true)}>开始测试</button>
        </div>
      ))}
      {legacy ? (
        <div className="study-step">
          <button type="button" disabled={pending} onClick={() => { if (!busy.current) router.push(routes.home); }}>
            保存进度并返回
          </button>
        </div>
      ) : sessionId && !result?.finished && (
        <div className="study-step">
          <button className="study-option" type="button" disabled={pending} onClick={() => endGroup(sessionId)}>
            结束本组
          </button>
        </div>
      )}
    </section>
  );
}
