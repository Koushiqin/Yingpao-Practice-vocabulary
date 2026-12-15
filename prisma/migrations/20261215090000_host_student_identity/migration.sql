ALTER TABLE "User" ADD COLUMN "hostStudentId" TEXT;

CREATE UNIQUE INDEX "User_hostStudentId_key" ON "User"("hostStudentId");
