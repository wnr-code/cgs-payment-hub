-- Environment and parent identity define the boundary between live and test data.
-- No worker operation changes them; require a deliberate migration if that ever
-- becomes necessary so existing history cannot silently cross environments.
CREATE TRIGGER applications_environment_immutable
BEFORE UPDATE OF environment, parent_application_id ON applications
WHEN NEW.environment IS NOT OLD.environment
  OR NEW.parent_application_id IS NOT OLD.parent_application_id
BEGIN
  SELECT RAISE(ABORT, 'application environment and sandbox parent are immutable');
END;
