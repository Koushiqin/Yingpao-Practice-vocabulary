"use client";

import { useState, type FormEvent } from "react";
import { maxDailyGoal, type DailyGoalSetting } from "../../lib/learning-contract";
import { postStudy } from "../../lib/study-client";

export function DailyGoalForm({ endpoint, initialGoal }: { endpoint: string; initialGoal: number | null }) {
  const [value, setValue] = useState(initialGoal === null ? "" : String(initialGoal));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    setSaved(false);
    try {
      const { goal } = await postStudy<DailyGoalSetting>(endpoint, { action: "daily-goal", goal: Number(value) });
      setValue(String(goal));
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败，请重试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="study-step" onSubmit={submit} noValidate>
      <label htmlFor="daily-goal">每日新词目标</label>
      <p id="daily-goal-help">按当天首次学会的新词计数。</p>
      <div className="study-actions">
        <input
          className="capacity-input" id="daily-goal" name="dailyGoal" type="number" step={1}
          min={1} max={maxDailyGoal} value={value} disabled={pending} aria-invalid={Boolean(error)}
          aria-describedby={error ? "daily-goal-help daily-goal-error" : "daily-goal-help"}
          onChange={(event) => { setValue(event.target.value); setSaved(false); setError(""); }}
        />
        <button className="button" type="submit" disabled={pending}>保存每日目标</button>
      </div>
      {error && <p id="daily-goal-error" role="alert">{error}</p>}
      {saved && <p role="status">每日目标已保存。</p>}
    </form>
  );
}
