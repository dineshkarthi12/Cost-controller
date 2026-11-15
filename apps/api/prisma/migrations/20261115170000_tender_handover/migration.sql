-- Handover of a won tender: cost rate kept on BOQ items, conversion recorded on the tender.

-- AlterTable
ALTER TABLE "BoqItem" ADD COLUMN     "costRate" DECIMAL(18,4);

-- AlterTable
ALTER TABLE "Tender" ADD COLUMN     "convertedAt" TIMESTAMP(3),
ADD COLUMN     "convertedById" TEXT;

