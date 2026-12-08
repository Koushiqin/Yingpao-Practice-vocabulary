import { demoUserId } from "./demo-account";
import { db } from "./db";

export function listDemoBooks() {
  return db.book.findMany({
    where: { OR: [{ kind: "SYSTEM" }, { ownerId: demoUserId }] },
    orderBy: [{ kind: "desc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      kind: true,
      _count: { select: { members: true } },
      members: {
        take: 4,
        orderBy: { word: { spelling: "asc" } },
        select: { word: { select: { id: true, spelling: true, meaning: true } } },
      },
    },
  });
}
