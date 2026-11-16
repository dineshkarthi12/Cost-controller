-- Rate analysis editing (wastage, labour norms, automatic rates) and the rate library.


-- AlterTable
ALTER TABLE "BoqItem" ADD COLUMN     "analysedRate" DECIMAL(18,4),
ADD COLUMN     "rateFromAnalysis" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rateTemplateId" TEXT;

-- AlterTable
ALTER TABLE "RateAnalysisLine" ADD COLUMN     "labourNormId" TEXT,
ADD COLUMN     "lineNo" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rateSource" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "rateUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "wastagePct" DECIMAL(9,6) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "RateTemplate" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "category" TEXT,
    "specification" TEXT,
    "rate" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateTemplateLine" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL DEFAULT 0,
    "component" TEXT NOT NULL,
    "materialId" TEXT,
    "labourNormId" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT,
    "coefficient" DECIMAL(18,4) NOT NULL,
    "wastagePct" DECIMAL(9,6) NOT NULL DEFAULT 0,
    "rateSource" TEXT NOT NULL DEFAULT 'MANUAL',
    "rate" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "rateUpdatedAt" TIMESTAMP(3),

    CONSTRAINT "RateTemplateLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RateTemplate_orgId_code_key" ON "RateTemplate"("orgId", "code");

-- CreateIndex
CREATE INDEX "RateTemplateLine_materialId_idx" ON "RateTemplateLine"("materialId");

-- AddForeignKey
ALTER TABLE "BoqItem" ADD CONSTRAINT "BoqItem_rateTemplateId_fkey" FOREIGN KEY ("rateTemplateId") REFERENCES "RateTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateAnalysisLine" ADD CONSTRAINT "RateAnalysisLine_labourNormId_fkey" FOREIGN KEY ("labourNormId") REFERENCES "LabourNorm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateTemplate" ADD CONSTRAINT "RateTemplate_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateTemplateLine" ADD CONSTRAINT "RateTemplateLine_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "RateTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateTemplateLine" ADD CONSTRAINT "RateTemplateLine_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateTemplateLine" ADD CONSTRAINT "RateTemplateLine_labourNormId_fkey" FOREIGN KEY ("labourNormId") REFERENCES "LabourNorm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Existing rate analysis lines: numbered per BOQ item; overhead / profit lines become "other" (markups are added on the estimate).
UPDATE "RateAnalysisLine" r SET "lineNo" = o.n
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "boqItemId" ORDER BY "component", "id") AS n FROM "RateAnalysisLine") o
WHERE r."id" = o."id";
UPDATE "RateAnalysisLine" SET "component" = 'OTHER' WHERE "component" IN ('OVERHEAD', 'PROFIT');

-- Each BOQ item's analysed rate from its existing lines.
UPDATE "BoqItem" b SET "analysedRate" = t.total
FROM (SELECT "boqItemId", SUM("amount") AS total FROM "RateAnalysisLine" GROUP BY "boqItemId") t
WHERE b."id" = t."boqItemId";
