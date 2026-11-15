-- Estimate: markups per project, project type and built-up area, saved estimate versions.

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "builtUpArea" DECIMAL(18,2),
ADD COLUMN     "estimateContingencyPct" DECIMAL(9,6) NOT NULL DEFAULT 0,
ADD COLUMN     "estimateOverheadPct" DECIMAL(9,6) NOT NULL DEFAULT 0,
ADD COLUMN     "estimateProfitPct" DECIMAL(9,6) NOT NULL DEFAULT 0,
ADD COLUMN     "projectType" TEXT;

-- CreateTable
CREATE TABLE "EstimateVersion" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "label" TEXT,
    "note" TEXT,
    "directCost" DECIMAL(18,2) NOT NULL,
    "grandTotal" DECIMAL(18,2) NOT NULL,
    "builtUpArea" DECIMAL(18,2),
    "snapshot" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EstimateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EstimateVersion_projectId_versionNo_key" ON "EstimateVersion"("projectId", "versionNo");

-- AddForeignKey
ALTER TABLE "EstimateVersion" ADD CONSTRAINT "EstimateVersion_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EstimateVersion" ADD CONSTRAINT "EstimateVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Tender estimate workspaces take the tender's type and built-up area.
UPDATE "Project" p SET "projectType" = t."projectType", "builtUpArea" = t."builtUpArea"
FROM "Tender" t WHERE t."workspaceId" = p."id";
