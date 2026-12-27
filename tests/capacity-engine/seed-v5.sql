-- Setor com os dados como estavam na produção em 24/12/2026: horas da célula diferentes da Capacidade e metas por máquina
-- lançadas por hora (214/h) com as horas antigas. Roda antes da migração v5, que precisa acertar tudo isso.
\set ON_ERROR_STOP on
INSERT INTO public.sectors VALUES ('33333333-3333-3333-3333-333333333333', 'Fábrica'), ('44444444-4444-4444-4444-444444444444', 'Sem capacidade');
INSERT INTO public.cells(id, name, shift_hours) VALUES
  ('c3000000-0000-0000-0000-000000000001', 'Embalagem', '{"shift1":8,"shift2":7.3,"shift3":6}'),
  ('c3000000-0000-0000-0000-000000000002', 'Separação', '{"shift1":8,"shift2":7.3,"shift3":8}'),
  ('c3000000-0000-0000-0000-000000000003', 'Chaparia corte', '{"shift1":8,"shift2":7.3,"shift3":6}'),
  ('c4000000-0000-0000-0000-000000000001', 'Pintura', '{"shift1":6,"shift2":5,"shift3":4}');
INSERT INTO public.sector_cells VALUES ('33333333-3333-3333-3333-333333333333', 'c3000000-0000-0000-0000-000000000001'),
  ('33333333-3333-3333-3333-333333333333', 'c3000000-0000-0000-0000-000000000002'),
  ('33333333-3333-3333-3333-333333333333', 'c3000000-0000-0000-0000-000000000003'),
  ('44444444-4444-4444-4444-444444444444', 'c4000000-0000-0000-0000-000000000001');
INSERT INTO public.cap_settings(sector_id) VALUES ('33333333-3333-3333-3333-333333333333');
INSERT INTO public.cap_shift_templates(sector_id, code, name, starts, ends, breaks, weekdays, active) VALUES
  ('33333333-3333-3333-3333-333333333333', 'T1', '1º turno', '06:00', '14:45', '[{"minutes":45,"kind":"refeicao"},{"minutes":15,"kind":"ds_dq"}]', '{1,2,3,4,5,6,7}', true),
  ('33333333-3333-3333-3333-333333333333', 'T2', '2º turno', '14:15', '23:00', '[{"minutes":45,"kind":"refeicao"},{"minutes":15,"kind":"ds_dq"}]', '{1,2,3,4,5,6,7}', true),
  ('33333333-3333-3333-3333-333333333333', 'T3', '3º turno', '21:45', '06:30', '[{"minutes":45,"kind":"refeicao"},{"minutes":15,"kind":"ds_dq"}]', '{1,2,3,4,5,6,7}', false);
INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000001', 'Projepack', 'Embalagem'),
  ('e3000000-0000-0000-0000-000000000002', 'Montagem de modulo', 'Embalagem'), ('e3000000-0000-0000-0000-000000000003', 'Serra', 'Chaparia corte'),
  ('e3000000-0000-0000-0000-000000000004', 'Fora do cálculo', 'Embalagem');
INSERT INTO public.cap_machine_types(id, sector_id, name, stage_code, stage_order, unit) VALUES
  ('b3000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'Corte', 'corte', 1, 'chapas'),
  ('b3000000-0000-0000-0000-000000000006', '33333333-3333-3333-3333-333333333333', 'Embalagem', 'embalagem', 6, 'pecas');
INSERT INTO public.cap_machines(machine_id, sector_id, machine_type_id, active) VALUES
  ('e3000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'b3000000-0000-0000-0000-000000000006', true),
  ('e3000000-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333', 'b3000000-0000-0000-0000-000000000006', true),
  ('e3000000-0000-0000-0000-000000000003', '33333333-3333-3333-3333-333333333333', 'b3000000-0000-0000-0000-000000000001', true),
  ('e3000000-0000-0000-0000-000000000004', '33333333-3333-3333-3333-333333333333', 'b3000000-0000-0000-0000-000000000006', false);
-- Projepack: 214/h com capacidade real 1500/h e nominal 1600/h, lançada há 10 dias. Montagem: 1500 em cada turno (não é por hora).
INSERT INTO public.production_machine_goals(date, shift, machine_id, cell_name, metric_unit, target, capacity, nominal_capacity)
SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date - 10, s.shift, 'e3000000-0000-0000-0000-000000000001', 'Embalagem', 'pieces', 214 * s.h, 1500 * s.h, 1600 * s.h
FROM (VALUES ('1º Turno', 8), ('2º Turno', 7.3), ('3º Turno', 6)) s(shift, h);
INSERT INTO public.production_machine_goals(date, shift, machine_id, cell_name, metric_unit, target)
SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date - 10, s.shift, 'e3000000-0000-0000-0000-000000000002', 'Embalagem', 'pieces', 1500
FROM (VALUES ('1º Turno'), ('2º Turno')) s(shift);
INSERT INTO public.production_daily_goals(date, shift, cell_name, metric_unit, target) VALUES
  ((now() AT TIME ZONE 'America/Sao_Paulo')::date - 10, '1º Turno', 'Chaparia corte', 'sheets', 150),
  ((now() AT TIME ZONE 'America/Sao_Paulo')::date - 10, '1º Turno', 'Separação', 'pieces', 1500);
