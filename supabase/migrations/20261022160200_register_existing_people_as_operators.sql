-- Authorized personnel registration, scoped to the existing LSM directory.
select private.register_people_as_operators_v1((select id from public.sectors where name='LSM' and active));

