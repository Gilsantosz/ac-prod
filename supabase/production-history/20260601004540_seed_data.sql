-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260601004540 / nome seed_data. Registro histórico: NÃO reaplicar.

INSERT INTO public.cells (name, description, notes) VALUES
  ('Célula A', 'Linha de Montagem A', ''),
  ('Célula B', 'Linha de Usinagem B', ''),
  ('Célula C', 'Linha de Embalagem C', '')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.operators (name, role, active) VALUES
  ('Carlos Silva', 'operator', TRUE),
  ('Ana Santos', 'operator', TRUE),
  ('Marcos Lima', 'operator', TRUE),
  ('Julia Costa', 'operator', TRUE)
ON CONFLICT DO NOTHING;

INSERT INTO public.automation_rules (name, trigger_type, threshold, condition, action_type, recipient, active) VALUES
  ('Alerta de Baixa Eficiência', 'efficiency', 70, 'below', 'notification', 'Supervisores', TRUE),
  ('Aviso de Queda de Produtividade', 'efficiency_drop', 10, 'drop', 'alert', 'Operadores', TRUE)
ON CONFLICT DO NOTHING;
