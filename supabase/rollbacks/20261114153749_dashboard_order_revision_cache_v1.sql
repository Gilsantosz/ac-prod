BEGIN;
SET LOCAL lock_timeout='3s';
DO $rollback$
DECLARE definition text;
BEGIN
 SELECT b.definition INTO STRICT definition FROM private.function_definition_backups_v1 b
 WHERE b.name='private.dashboard_external_completion_revision_v1(uuid[])'
 AND b.migration='20261114153749';
 EXECUTE definition;
END $rollback$;
COMMIT;
