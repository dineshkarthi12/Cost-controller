-- Alerts that asked someone to act are read once the action is done; this clears the ones left from before.
-- Approval alerts whose record has no approval request still pending:
UPDATE "Notification" n
SET "readAt" = CURRENT_TIMESTAMP
WHERE n."readAt" IS NULL
  AND n."type" IN ('APPROVAL_PENDING', 'APPROVAL_ESCALATED')
  AND n."entityId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "ApprovalRequest" r WHERE r."entityId" = n."entityId" AND r."status" = 'PENDING');

-- Verification alerts for measurements no longer waiting for verification:
UPDATE "Notification" n
SET "readAt" = CURRENT_TIMESTAMP
WHERE n."readAt" IS NULL
  AND n."type" = 'MEASUREMENT_VERIFICATION'
  AND n."entityId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "Measurement" m WHERE m."id" = n."entityId" AND m."status" = 'SUBMITTED');
