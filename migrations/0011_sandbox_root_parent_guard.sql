-- Reinstall the final Sandbox parent guard for databases that already applied
-- 0010 before its root-parent validation was tightened. Keep this as a forward
-- migration so local and deployed databases converge without editing history.
DROP TRIGGER IF EXISTS applications_sandbox_parent_insert;
CREATE TRIGGER applications_sandbox_parent_insert
BEFORE INSERT ON applications
WHEN (NEW.environment = 'sandbox' AND NOT EXISTS (
        SELECT 1 FROM applications parent
        WHERE parent.id = NEW.parent_application_id AND parent.environment = 'live'
          AND parent.parent_application_id IS NULL
      )) OR (NEW.environment = 'live' AND NEW.parent_application_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'sandbox applications must reference a root live parent application');
END;

DROP TRIGGER IF EXISTS applications_sandbox_parent_update;
CREATE TRIGGER applications_sandbox_parent_update
BEFORE UPDATE OF environment, parent_application_id ON applications
WHEN (NEW.environment = 'sandbox' AND NOT EXISTS (
        SELECT 1 FROM applications parent
        WHERE parent.id = NEW.parent_application_id AND parent.environment = 'live'
          AND parent.parent_application_id IS NULL
      )) OR (NEW.environment = 'live' AND NEW.parent_application_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'sandbox applications must reference a root live parent application');
END;
