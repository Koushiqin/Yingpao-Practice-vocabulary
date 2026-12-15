import type { Metadata } from "next";
import { requirePageStudent } from "../../lib/student-identity";
import { listStudentTeacherTasks } from "../../lib/teacher-tasks";

export const metadata: Metadata = { title: "老师任务" };
export const dynamic = "force-dynamic";

export default async function TeacherTasksPage() {
  const { userId } = await requirePageStudent();
  const tasks = await listStudentTeacherTasks(userId, new Date());

  return (
    <>
      <header className="page-heading"><h1>老师任务</h1></header>
      {tasks.length ? (
        <div className="book-grid">
          {tasks.map(({ taskId, bookTitle, version, startDay, deadline, startPosition, wordCount, hasStarted }) => (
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
              </dl>
            </article>
          ))}
        </div>
      ) : <p className="notice">暂无老师任务。</p>}
    </>
  );
}
