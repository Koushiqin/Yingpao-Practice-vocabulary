ALTER TABLE "XlsxImportPreview" ADD COLUMN "confirmedHash" TEXT;
ALTER TABLE "XlsxImportPreview" ADD COLUMN "confirmedBookId" TEXT;
CREATE TABLE "BookUnit" (
  "bookId" TEXT NOT NULL, "id" TEXT NOT NULL, "name" TEXT NOT NULL, "position" INTEGER NOT NULL,
  PRIMARY KEY ("bookId","id"),
  FOREIGN KEY ("bookId") REFERENCES "Book"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BookUnit_bookId_position_key" ON "BookUnit"("bookId","position");
CREATE TABLE "UnitWord" (
  "bookId" TEXT NOT NULL, "unitId" TEXT NOT NULL, "wordId" TEXT NOT NULL, "position" INTEGER NOT NULL,
  PRIMARY KEY ("bookId","unitId","wordId"),
  FOREIGN KEY ("bookId","unitId") REFERENCES "BookUnit"("bookId","id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("bookId","wordId") REFERENCES "BookWord"("bookId","wordId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "UnitWord_bookId_unitId_position_key" ON "UnitWord"("bookId","unitId","position");
CREATE INDEX "UnitWord_bookId_wordId_idx" ON "UnitWord"("bookId","wordId");
