-- Quantity take-off as a measurement sheet: deduction lines, line order, and the take-off total on the BOQ item.

-- AlterTable
ALTER TABLE "BoqItem" ADD COLUMN     "qtyFromTakeoff" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "takeoffQty" DECIMAL(18,4);

-- AlterTable
ALTER TABLE "QuantityTakeoff" ADD COLUMN     "isDeduction" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lineNo" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "QuantityTakeoff_boqItemId_lineNo_idx" ON "QuantityTakeoff"("boqItemId", "lineNo");

-- Existing take-off records: number the lines per BOQ item in date order and store each item's total.
UPDATE "QuantityTakeoff" q SET "lineNo" = o.n
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "boqItemId" ORDER BY "date", "createdAt") AS n FROM "QuantityTakeoff") o
WHERE q."id" = o."id";

UPDATE "BoqItem" b SET "takeoffQty" = t.total
FROM (SELECT "boqItemId", SUM("quantity") AS total FROM "QuantityTakeoff" GROUP BY "boqItemId") t
WHERE b."id" = t."boqItemId";
