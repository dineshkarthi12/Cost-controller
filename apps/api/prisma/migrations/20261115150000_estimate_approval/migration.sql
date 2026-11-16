-- Estimate approval (ESTIMATE workflow) and the estimate version a tender was submitted at.

-- AlterTable
ALTER TABLE "EstimateVersion" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE "Tender" ADD COLUMN     "submittedVersionId" TEXT;

-- AddForeignKey
ALTER TABLE "Tender" ADD CONSTRAINT "Tender_submittedVersionId_fkey" FOREIGN KEY ("submittedVersionId") REFERENCES "EstimateVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

