import type { Prisma } from "@prisma/client";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { db } from "./db";
import { demoUserId } from "./demo-account";

// The resolver returns the ID from a verified host session, before local mapping.
type HostStudentResolver = (request?: Request) => Promise<{ hostStudentId: string } | null>;
const hostStudentResolvers = new AsyncLocalStorage<HostStudentResolver>();

export function withHostStudentResolver<T>(resolver: HostStudentResolver, work: () => T): T {
  return hostStudentResolvers.run(resolver, work);
}

class StudentIdentityError extends Error {
  constructor() {
    super("请先登录学习系统。");
  }
}

export async function resolveOrCreateStudent(tx: Prisma.TransactionClient, hostStudentId: string): Promise<{ userId: string }> {
  const { id } = await tx.user.upsert({
    where: { hostStudentId },
    create: { id: randomUUID(), hostStudentId, displayName: "学生" },
    update: { hostStudentId },
    select: { id: true },
  });
  return { userId: id };
}

export async function requireStudent(request?: Request): Promise<{ userId: string }> {
  if (process.env.VOCAB_IDENTITY_MODE === "demo") return { userId: demoUserId };
  const identity = await hostStudentResolvers.getStore()?.(request);
  const hostStudentId = identity?.hostStudentId;
  if (typeof hostStudentId !== "string" || !hostStudentId.trim()) throw new StudentIdentityError();
  return resolveOrCreateStudent(db, hostStudentId);
}

export async function withStudent(request: Request | undefined, work: (userId: string) => Promise<Response>) {
  try {
    const { userId } = await requireStudent(request);
    const response = await work(userId);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    if (error instanceof StudentIdentityError) return Response.json({ message: error.message }, {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
    throw error;
  }
}

export async function requirePageStudent() {
  try {
    return await requireStudent();
  } catch (error) {
    if (error instanceof StudentIdentityError) notFound();
    throw error;
  }
}
