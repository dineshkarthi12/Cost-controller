-- AlterTable
ALTER TABLE "ContractorBill" ADD COLUMN     "tdsAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsRate" DECIMAL(9,6) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsSection" TEXT;

-- AlterTable
ALTER TABLE "Party" ADD COLUMN     "pan" TEXT;

-- AlterTable
ALTER TABLE "Subcontract" ADD COLUMN     "tdsRate" DECIMAL(9,6) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsSection" TEXT;

