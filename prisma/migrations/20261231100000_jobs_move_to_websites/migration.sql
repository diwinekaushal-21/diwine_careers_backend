-- Jobs and applications now live in each website's own database.
-- Stops, changing nothing, if this database still holds any: move them first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "job") OR EXISTS (SELECT 1 FROM "application") THEN
    RAISE EXCEPTION 'This database still has jobs or applications. Move them to the website databases before running this migration.';
  END IF;
END $$;

DROP TABLE "application_event";
DROP TABLE "application";
DROP TABLE "job";

DROP TYPE "EventKind";
DROP TYPE "Stage";
DROP TYPE "JobStatus";
DROP TYPE "Workplace";
DROP TYPE "EmploymentType";
DROP TYPE "Site";
