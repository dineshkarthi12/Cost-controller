-- AlterTable
ALTER TABLE "ClientBill" ADD COLUMN     "irn" TEXT,
ADD COLUMN     "irnAckDate" TIMESTAMP(3),
ADD COLUMN     "irnAckNo" TEXT;

