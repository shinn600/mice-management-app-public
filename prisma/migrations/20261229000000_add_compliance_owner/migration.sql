-- CreateTable
CREATE TABLE "ComplianceOwner" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "experimentApprovalId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    CONSTRAINT "ComplianceOwner_experimentApprovalId_fkey" FOREIGN KEY ("experimentApprovalId") REFERENCES "ExperimentApproval" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ComplianceOwner_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ComplianceOwner_experimentApprovalId_userId_key" ON "ComplianceOwner"("experimentApprovalId", "userId");
