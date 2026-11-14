-- Tender / enquiry register with tender documents (revisions).
-- CreateTable
CREATE TABLE "Tender" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "clientId" TEXT,
    "clientName" TEXT,
    "location" TEXT,
    "projectType" TEXT NOT NULL DEFAULT 'OTHER',
    "builtUpArea" DECIMAL(18,2),
    "receivedDate" DATE,
    "dueDate" DATE NOT NULL,
    "dueTime" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PREPARING',
    "estimatorId" TEXT,
    "workspaceId" TEXT,
    "submittedAt" TIMESTAMP(3),
    "submittedValue" DECIMAL(18,2),
    "decidedAt" DATE,
    "outcomeNote" TEXT,
    "remarks" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TenderDocument" (
    "id" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "docKey" TEXT NOT NULL,
    "docNo" TEXT,
    "title" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "receivedDate" DATE,
    "remarks" TEXT,
    "fileId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenderDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tender_workspaceId_key" ON "Tender"("workspaceId");

-- CreateIndex
CREATE INDEX "Tender_orgId_status_dueDate_idx" ON "Tender"("orgId", "status", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "Tender_orgId_number_key" ON "Tender"("orgId", "number");

-- CreateIndex
CREATE INDEX "TenderDocument_tenderId_category_idx" ON "TenderDocument"("tenderId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "TenderDocument_tenderId_docKey_revision_key" ON "TenderDocument"("tenderId", "docKey", "revision");

-- AddForeignKey
ALTER TABLE "Tender" ADD CONSTRAINT "Tender_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tender" ADD CONSTRAINT "Tender_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tender" ADD CONSTRAINT "Tender_estimatorId_fkey" FOREIGN KEY ("estimatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tender" ADD CONSTRAINT "Tender_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tender" ADD CONSTRAINT "Tender_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenderDocument" ADD CONSTRAINT "TenderDocument_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "Tender"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenderDocument" ADD CONSTRAINT "TenderDocument_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "FileObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenderDocument" ADD CONSTRAINT "TenderDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

