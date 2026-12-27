-- Expand eligible responsible managers; keep assignment authority, scope,
-- revisions, locks, audit and existing bindings unchanged.
DO $migration$
DECLARE definition text; patched text; identity text; anchor text;
BEGIN
  FOREACH identity IN ARRAY ARRAY[
    'private.hr_set_employee_supervisor(uuid,uuid,uuid,integer)',
    'private.hr_workspace_snapshot(date,date)'
  ] LOOP
    definition := pg_get_functiondef(identity::regprocedure);
    anchor := 'p.role IN(''supervisor'',''manager'')';
    IF strpos(definition, anchor) > 0 THEN
      IF (length(definition)-length(replace(definition,anchor,''))) <> length(anchor) THEN
        RAISE EXCEPTION 'HR_MANAGER_ROLES_DRIFT: %', identity;
      END IF;
      patched := replace(definition,anchor,'p.role IN(''admin'',''manager'',''supervisor'')');
    ELSIF strpos(definition,'p.role IN(''admin'',''manager'',''supervisor'')') > 0 THEN
      patched := definition;
    ELSE
      RAISE EXCEPTION 'HR_MANAGER_ROLES_DRIFT: %', identity;
    END IF;
    IF identity = 'private.hr_workspace_snapshot(date,date)' THEN
      anchor := 'jsonb_build_object(''id'',p.id,''name'',p.name) ORDER BY p.name,p.id)';
      IF strpos(patched,anchor)>0 THEN
        IF (length(patched)-length(replace(patched,anchor,''))) <> length(anchor) THEN
          RAISE EXCEPTION 'HR_MANAGER_ROLES_SNAPSHOT_DRIFT';
        END IF;
        patched := replace(patched,anchor,'jsonb_build_object(''id'',p.id,''name'',p.name,''role'',p.role) ORDER BY p.name,p.id)');
      ELSIF strpos(patched,'jsonb_build_object(''id'',p.id,''name'',p.name,''role'',p.role) ORDER BY p.name,p.id)')=0 THEN
        RAISE EXCEPTION 'HR_MANAGER_ROLES_SNAPSHOT_DRIFT';
      END IF;
    END IF;
    EXECUTE patched;
  END LOOP;
END $migration$;
