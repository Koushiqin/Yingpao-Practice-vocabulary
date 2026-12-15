import type { Metadata } from "next";
import Link from "next/link";
import { learningDay, shanghaiTimeZone } from "../../lib/learning-day";
import { routes } from "../../lib/routes";
import { requirePageStudent } from "../../lib/student-identity";
import { listStudentTeacherTasks } from "../../lib/teacher-tasks";

export const metadata: Metadata = { title: "老师任务" };
export const dynamic = "force-dynamic";

export default async function TeacherTasksPage() {
  const { userId } = await requirePageStudent();
  const now = new Date();
  const yesterday = learningDay(now, -1, shanghaiTimeZone);
  const tasks = await listStudentTeacherTasks(userId, now);

  return (
    <>
      <header className="page-heading"><h1>老师任务</h1></header>
      {tasks.length ? (
        <div className="book-grid">
          {tasks.map(({ taskId, bookTitle, version, startDay, deadline, startPosition, wordCount, hasStarted,
            passedCount, remainingCount, todayBatch, todayPlanned, olderBatches, overdue }) => (
            <article className="book-card" key={taskId}>
              <header>
                <h2>{bookTitle}</h2>
                <p>{version}{!hasStarted && " · 尚未开始"}</p>
              </header>
              <dl>
                <div>
                  <dt>选词范围</dt>
                  <dd>第 {startPosition}–{startPosition + wordCount - 1} 个词，共 {wordCount} 词</dd>
                </div>
                <div><dt>开始日</dt><dd><time dateTime={startDay}>{startDay}</time></dd></div>
                <div><dt>截止日</dt><dd><time dateTime={deadline}>{deadline}</time></dd></div>
                <div><dt>任务进度</dt><dd>{passedCount} / {wordCount} 词，剩余 {remainingCount} 词</dd></div>
                {todayPlanned > 0 && (
                  <div><dt>今日批次</dt><dd>今日计划 {todayPlanned} 词，尚未开始</dd></div>
                )}
                {todayBatch && (
                  <div><dt>今日批次</dt><dd>{todayBatch.passed} / {todayBatch.total} 词
                    {todayBatch.passed === todayBatch.total && "，已完成"}</dd></div>
                )}
                {olderBatches.map(batch => (
                  <div key={batch.day}>
                    <dt><time dateTime={batch.day}>{batch.day}</time> 批次</dt>
                    <dd>{batch.remaining > 0
                      ? `先续做${batch.day === yesterday ? "昨日" : "该批次"}剩余 ${batch.remaining} 词`
                      : `${batch.passed} / ${batch.total} 词，已补完`}</dd>
                  </div>
                ))}
              </dl>
              {overdue && <p>已逾期，<Link href={routes.learn}>继续补学</Link></p>}
              {!overdue && todayPlanned > 0 && <Link href={routes.learn}>开始学习</Link>}
              {!overdue && (olderBatches.some(batch => batch.remaining > 0)
                || (todayBatch && todayBatch.passed < todayBatch.total)) && <Link href={routes.learn}>继续学习</Link>}
            </article>
          ))}
        </div>
      ) : <p className="notice">暂无老师任务。</p>}
    </>
  );
}
