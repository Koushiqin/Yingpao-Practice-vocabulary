"use client";

import { createContext, useCallback, useContext, useId, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";

type Blocker = "draft" | "pending";
const DetailContext = createContext<((id: string, blocker?: Blocker) => void) | null>(null);
const ReturnContext = createContext<{ leave: () => void; feedback: string } | null>(null);
const MembershipContext = createContext<{
  revision: number;
  invalidate: () => void;
  currentRevision: () => number;
} | null>(null);

export function useBookMembershipChanges() {
  const changes = useContext(MembershipContext);
  if (!changes) throw new Error("Book membership changes require BookDetailControls.");
  return changes;
}

export function useDetailWrite(draft = false, { waitForTransition = true } = {}) {
  const [saving, setSaving] = useState(false);
  const [pending, startTransition] = useTransition();
  const register = useContext(DetailContext);
  const id = useId();
  useLayoutEffect(() => {
    if (!register || (!saving && !draft)) return;
    register(id, saving ? "pending" : "draft");
    return () => register(id);
  }, [register, id, saving, draft]);
  function write(request: () => Promise<void>) {
    setSaving(true);
    async function save() {
      try {
        await request();
      } finally {
        setSaving(false);
      }
    }
    if (waitForTransition) startTransition(save);
    else void save();
  }
  return [saving || (waitForTransition && pending), write] as const;
}

export function BookDetailReturnButton() {
  const controls = useContext(ReturnContext);
  if (!controls) throw new Error("Book detail return requires BookDetailControls.");
  return <button type="button" className="button" onClick={controls.leave}>保存并返回</button>;
}

export function BookDetailReturnFeedback() {
  const controls = useContext(ReturnContext);
  if (!controls) throw new Error("Book detail return feedback requires BookDetailControls.");
  return controls.feedback ? <p role="status">{controls.feedback}</p> : null;
}

export function BookDetailControls({ children }: { children: ReactNode }) {
  const router = useRouter();
  const blockers = useRef(new Map<string, Blocker>());
  const [feedback, setFeedback] = useState("");
  const membershipRevision = useRef(0);
  const [revision, setRevision] = useState(0);
  const currentRevision = useCallback(() => membershipRevision.current, []);
  const invalidate = useCallback(() => {
    membershipRevision.current += 1;
    setRevision(membershipRevision.current);
  }, []);
  const register = useCallback((id: string, blocker?: Blocker) => {
    if (blocker) blockers.current.set(id, blocker);
    else blockers.current.delete(id);
    setFeedback("");
  }, []);
  function leave() {
    if (Array.from(blockers.current.values()).includes("pending")) {
      setFeedback("正在保存，请稍候。");
    } else if (blockers.current.size) {
      setFeedback("请先处理尚未提交的录入或编辑。");
    } else {
      router.push("/books");
    }
  }
  return <DetailContext.Provider value={register}>
    <ReturnContext.Provider value={{ leave, feedback }}>
      <MembershipContext.Provider value={{ revision, invalidate, currentRevision }}>
        {children}
      </MembershipContext.Provider>
    </ReturnContext.Provider>
  </DetailContext.Provider>;
}
