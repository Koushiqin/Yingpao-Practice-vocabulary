import { PrismaClient } from "@prisma/client";

const globalDatabase = globalThis as typeof globalThis & { vocabularyDb?: PrismaClient };

export const db = globalDatabase.vocabularyDb ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalDatabase.vocabularyDb = db;
}
