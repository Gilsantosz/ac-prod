-- Telegram e e-mail: o disparador rodava a cada 10 minutos (*/10), então um envio
-- marcado para 09:21 só saía às 09:30 (atraso mediano de 9 minutos, até 29 com
-- nova tentativa). Passa a rodar a cada minuto, como o do WhatsApp.
-- Só a frequência muda: URL, cabeçalhos, segredo, corpo e prazo ficam iguais.
-- Rodar mais vezes não duplica envio: cada horário tem chave única por agenda
-- (claim_due_report_schedules) e cada parte da mensagem tem trava própria.
-- Reverter: supabase/rollbacks/20261224040000_report_scheduler_every_minute_v1.sql
DO $$
DECLARE task record;
BEGIN
 SELECT jobid,schedule INTO task FROM cron.job WHERE jobname='run-send-scheduled-reports';
 -- Ambiente sem envio agendado (o banco de teste, por exemplo): nada a mudar.
 IF task.jobid IS NULL OR task.schedule='* * * * *' THEN RETURN; END IF;
 IF task.schedule<>'*/10 * * * *' THEN RAISE EXCEPTION 'REPORT_CRON_SCHEDULE_UNEXPECTED'; END IF;
 PERFORM cron.alter_job(task.jobid,schedule:='* * * * *');
END $$;
