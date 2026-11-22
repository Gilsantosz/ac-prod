-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260718224454 / nome 039_sync_trigger_report_schedules. Registro histórico: NÃO reaplicar.

-- Criar a função do trigger para sincronização
CREATE OR REPLACE FUNCTION public.sync_report_schedule_recipients()
RETURNS trigger AS $$
BEGIN
  -- 1. Remover destinatários antigos
  DELETE FROM public.report_schedule_recipients WHERE schedule_id = NEW.id;

  -- 2. Inserir profiles vinculados
  IF NEW.recipient_profile_ids IS NOT NULL AND array_length(NEW.recipient_profile_ids, 1) > 0 THEN
    FOR i IN 1..array_length(NEW.recipient_profile_ids, 1) LOOP
      DECLARE
        v_prof_id uuid := NEW.recipient_profile_ids[i]::uuid;
        v_email text;
      BEGIN
        SELECT email INTO v_email FROM public.profiles WHERE id = v_prof_id;
        IF v_email IS NOT NULL THEN
          INSERT INTO public.report_schedule_recipients (schedule_id, profile_id, recipient_name_snapshot, recipient_email_snapshot, active)
          VALUES (NEW.id, v_prof_id, v_email, v_email, true)
          ON CONFLICT DO NOTHING;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- Ignorar erros de UUID/profile inválido
      END;
    END LOOP;
  END IF;

  -- 3. Inserir emails adicionais
  IF NEW.extra_emails IS NOT NULL AND array_length(NEW.extra_emails, 1) > 0 THEN
    FOR i IN 1..array_length(NEW.extra_emails, 1) LOOP
      DECLARE
        v_email text := TRIM(NEW.extra_emails[i]);
      BEGIN
        IF v_email IS NOT NULL AND v_email LIKE '%@%' THEN
          INSERT INTO public.report_schedule_recipients (schedule_id, external_email, recipient_name_snapshot, recipient_email_snapshot, active)
          VALUES (NEW.id, v_email, v_email, v_email, true)
          ON CONFLICT DO NOTHING;
        END IF;
      END;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Associar o trigger à tabela
DROP TRIGGER IF EXISTS trg_sync_report_schedule_recipients ON public.report_schedules;
CREATE TRIGGER trg_sync_report_schedule_recipients
  AFTER INSERT OR UPDATE OF recipient_profile_ids, extra_emails
  ON public.report_schedules
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_report_schedule_recipients();
