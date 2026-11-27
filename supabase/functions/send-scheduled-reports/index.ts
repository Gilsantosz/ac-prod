import { personalReportSchedule } from '../_shared/recipientReportScope.mjs';
import { emailReportGenerationFailure } from '../_shared/emailReportErrors.mjs';
import { prepareTelegramBatch, deliverTelegramBatch } from '../_shared/reportDistribution.ts';
import { prepareTelegramReport, deliverTelegramRun, finishTelegramSchedule, blockTelegramRun, safeReportError } from '../_shared/telegramReportsCore.ts';
import { Buffer } from "node:buffer";
import { createWorkspaceClient, createScheduleWorkspaceClient } from '../_shared/sectorWorkspace.ts';
import { fetchReportDataForType } from "./reportFetcher.ts";
import { renderReportFragmentHtml, wrapEmailTemplate } from "./reportRenderer.ts";
import { generateReportPdf } from "./pdfGenerator.ts";
import { generateReportExcelHtml, generateReportCsv, safeFilename } from "./excelGenerator.ts";
import { sendEmail, verifyEmailTransport } from "./emailSender.ts";
import { calculateNextRun } from "./nextRun.ts";
import { REPORT_TYPE_LABELS } from "./labels.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char] || char));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseServiceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const supabase = createWorkspaceClient(req, supabaseUrl, supabaseServiceRole);

  try {
    let body: any = {};
    try { body = await req.json(); } catch { body = {}; }

    const { scheduleId, test } = body;

    if (scheduleId) {
      const authorization = req.headers.get('Authorization') || '';
      const token = authorization.replace(/^Bearer\s+/i, '');
      if (!token) throw new Error('Autenticação necessária para executar um relatório manual.');

      const { data: authData, error: authError } = await supabase.auth.getUser(token);
      if (authError || !authData.user) throw new Error('Sessão inválida ou expirada.');

      const { data: profile } = await supabase
        .from('profiles')
        .select('role, active, permissions')
        .eq('id', authData.user.id)
        .maybeSingle();

      const canSend = profile?.active !== false && (
        ['admin', 'manager'].includes(profile?.role)
        || profile?.permissions?.send_reports === true
        || profile?.permissions?.schedule_reports === true
        || profile?.permissions?.manage_automations === true
      );
      if (!canSend) throw new Error('Sem permissão para executar relatórios por e-mail.');
    } else {
      const cronSecret = req.headers.get('x-cron-secret') || '';
      const { data: validCronSecret, error: secretError } = await supabase
        .rpc('verify_report_cron_secret', { p_secret: cronSecret });
      if (secretError || validCronSecret !== true) {
        throw new Error('Chamada de agendamento não autorizada.');
      }
    }

    if (!scheduleId && body.action === 'diagnostics') {
      return new Response(JSON.stringify({ email: await verifyEmailTransport(), checkedAt: new Date().toISOString() }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const lockToken = crypto.randomUUID();
    const results = [];

    let schedulesToProcess: any[] = [];

    if (scheduleId) {
      // ─── CASO 1: EXECUÇÃO INDIVIDUAL (MANUAL/TESTE/IA) ──────────────────────
      const { data: schedule, error: fetchError } = await supabase
        .from('report_schedules')
        .select('*')
        .eq('id', scheduleId)
        .single();
      
      if (fetchError || !schedule) {
        throw new Error(fetchError?.message || 'Agendamento não encontrado.');
      }

      if (schedule.channel === 'telegram') throw new Error('REPORT_PREVIEW_REQUIRED');

      // Criar a run no banco
      const runKey = `manual:${schedule.id}:${new Date().getTime()}`;
      const { data: run, error: runError } = await supabase
        .from('report_schedule_runs')
        .insert({
          schedule_id: schedule.id,
          trigger_source: test ? 'test' : 'manual',
          scheduled_for: new Date().toISOString(),
          status: 'processing',
          idempotency_key: runKey,
          started_at: new Date().toISOString()
        })
        .select()
        .single();

      if (runError) throw runError;

      schedulesToProcess.push({
        ...schedule,
        run_id: run.id,
        test_mode: !!test
      });
    } else {
      // ─── CASO 2: EXECUÇÃO CONCORRENTE VIA CRON (claim_due_report_schedules) ──
      const { data: claimedSchedules, error: claimError } = await supabase
        .rpc('claim_due_report_schedules', {
          p_lock_token: lockToken
        });

      if (claimError) throw claimError;

      if (claimedSchedules && claimedSchedules.length > 0) {
        for (const cs of claimedSchedules) {
          // Carregar detalhes completos do schedule
          const { data: schedule } = await supabase
            .from('report_schedules')
            .select('*')
            .eq('id', cs.schedule_id)
            .single();

          if (schedule) {
            schedulesToProcess.push({
              ...schedule,
              run_id: cs.run_id,
              test_mode: false
            });
          }
        }
      }
    }

    const service = supabase;
    // Recover only durable retries or abandoned leases; previews never send automatically.
    if (!scheduleId) {
      const now = new Date().toISOString();
      const stale = new Date(Date.now() - 600000).toISOString();
      const pending = await service.from('report_schedule_runs').select('id,schedule_id,status,distribution_snapshot').eq('channel','telegram')
        .or(`and(status.eq.retry_wait,next_retry_at.lte.${now}),and(status.eq.processing,locked_at.lt.${stale}),and(status.eq.queued,distribution_snapshot.not.is.null)`).limit(3);
      if (pending.error) throw pending.error;
      for (const run of pending.data || []) {
        let scoped: any;
        try {
          scoped = await createScheduleWorkspaceClient(service, run.schedule_id, supabaseUrl, supabaseServiceRole);
          if (run.distribution_snapshot) {
            const parentSchedule=await scoped.client.from('report_schedules').select('*').eq('id',run.schedule_id).single();
            if (parentSchedule.error || !parentSchedule.data?.enabled) continue;
            const batch=await prepareTelegramBatch(scoped.client,parentSchedule.data,scoped.context,{runId:run.id});
            results.push(await deliverTelegramBatch(scoped.client,batch.parent));
          } else results.push(await deliverTelegramRun(scoped.client, run.id));
        } catch (error) {
          if (scoped) results.push(await blockTelegramRun(scoped.client, run.id, error));
          else results.push({runId:run.id,status:'blocked',success:false,error:'REPORT_WORKSPACE_UNASSIGNED'});
        }
      }
    }
    // Processar os agendamentos selecionados
    for (const schedule of schedulesToProcess) {
      const runId = schedule.run_id;
      let supabase = service;
      let totalSuccess = 0;
      let totalFailed = 0;

      try {
        const scoped = await createScheduleWorkspaceClient(service, schedule.id, supabaseUrl, supabaseServiceRole);
        supabase = scoped.client;
        if (schedule.channel === 'telegram') {
          let result;
          try {
            if (!schedule.telegram_destination_id) {
              const batch=await prepareTelegramBatch(supabase,schedule,scoped.context,{runId});
              result=await deliverTelegramBatch(supabase,batch.parent);
            } else {
              const prepared = await prepareTelegramReport(supabase, schedule, scoped.context, {runId});
              result = await deliverTelegramRun(supabase, prepared.run.id);
            }
          } catch (error) {
            // The cron claim leased this occurrence with lockToken. Passing it lets
            // the failure be recorded as blocked with its code instead of staying
            // "processing" indefinitely as if another worker still owned it.
            console.error(JSON.stringify({ event: 'telegram_schedule_failed', scheduleId: schedule.id, runId, error: safeReportError(error) }));
            result = await blockTelegramRun(supabase, runId, error, { lock: schedule.test_mode ? null : lockToken });
          }
          await finishTelegramSchedule(supabase, schedule, result);
          results.push({scheduleId:schedule.id,...result});
          continue;
        }
        await supabase
          .from('report_schedules')
          .update({
            last_attempt_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', schedule.id);

        // 1. Resolver todos os e-mails e contatos destinatários
        const resolved=await supabase.rpc('report_distribution_targets_v1',{p_schedule:schedule.id});
        if (resolved.error) throw resolved.error;
        const recipientsList: Array<{email:string;name:string;profile_id?:string;contact_id?:string;cells?:string[]}> = (resolved.data || [])
          .filter((p:any)=>p.email)
          .map((p:any)=>({email:p.email.trim().toLowerCase(),name:p.name || p.email,profile_id:p.profile_id,contact_id:p.contact_id,cells:p.cells}));

        // C. Endereços extras configurados explicitamente no agendamento
        if (Array.isArray(schedule.extra_emails)) {
          schedule.extra_emails
            .map((email: unknown) => String(email || '').trim().toLowerCase())
            .filter((email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
            .forEach((email: string) => {
              recipientsList.push({ email, name: email });
            });
        }

        // Remover duplicados por e-mail
        const uniqueRecipientsMap = new Map<string, typeof recipientsList[0]>();
        recipientsList.forEach(r => {
          const previous=uniqueRecipientsMap.get(r.email);
          if (!previous) uniqueRecipientsMap.set(r.email,r);
          else if ((previous.profile_id || previous.contact_id) && (r.profile_id || r.contact_id)) previous.cells=(previous.cells || []).filter(c=>r.cells?.includes(c));
          else if (!(previous.profile_id || previous.contact_id) && (r.profile_id || r.contact_id)) uniqueRecipientsMap.set(r.email,r);
        });
        const finalRecipients = [...uniqueRecipientsMap.values()];

        if (finalRecipients.length === 0) {
          console.log(`[MES Scheduler] Nenhum destinatário resolvido para ${schedule.name}. Ignorando.`);
          const errorMessage = 'Nenhum destinatário válido resolvido.';
          const nextRun = calculateNextRun(schedule.frequency, schedule.time_local);
          await supabase
            .from('report_schedule_runs')
            .update({ status: 'skipped', last_error: errorMessage, finished_at: new Date().toISOString() })
            .eq('id', runId);
          if (!schedule.test_mode) {
            await supabase
              .from('report_schedules')
              .update({
                next_run_at: nextRun.toISOString(),
                last_failure_at: new Date().toISOString(),
                last_error: errorMessage,
                consecutive_failures: (schedule.consecutive_failures || 0) + 1,
                updated_at: new Date().toISOString(),
              })
              .eq('id', schedule.id);
          }
          results.push({
            scheduleId: schedule.id,
            name: schedule.name,
            status: 'skipped',
            success: false,
            error: errorMessage,
          });
          continue;
        }

        const allAttachmentWarnings:string[]=[];
        const deliveryErrors:string[]=[];
        const contentCache=new Map<string,any>();
        const renderPersonalEmail=async (personalSchedule:any)=> {

        const reportTypes = personalSchedule.report_types || [personalSchedule.report_type || 'daily_production'];
        let combinedHtmlBody = '';
        const attachments: any[] = [];
        const attachmentWarnings: string[] = [];

        // Carregar células se OEE for selecionado
        let cellsData: any[] = [];
        if (reportTypes.includes('oee')) {
          const { data: cells } = await supabase.from('cells').select('*');
          cellsData = cells || [];
        }

        for (const type of reportTypes) {
          const reportData = await fetchReportDataForType(supabase, type, personalSchedule);
          const fragmentHtml = renderReportFragmentHtml(type, reportData, cellsData);
          
          combinedHtmlBody += `
            <div style="margin-bottom: 40px; border-bottom: 1px solid #f1f5f9; padding-bottom: 25px;">
              <h2 style="color: #0f172a; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 16px; font-family:sans-serif; font-size: 16px;">
                ${escapeHtml(REPORT_TYPE_LABELS[type] || type)}
              </h2>
              ${fragmentHtml}
            </div>
          `;

          // Gerar anexos
          if (['pdf', 'xlsx', 'csv'].includes(personalSchedule.format)) {
            const filenameBase = `${safeFilename(personalSchedule.name)}_${type}`;
            try {
              if (personalSchedule.format === 'pdf') {
                const pdfBytes = await generateReportPdf(type, reportData, personalSchedule);
                attachments.push({
                  filename: `${filenameBase}.pdf`,
                  content: Buffer.from(pdfBytes).toString('base64'),
                  contentType: 'application/pdf'
                });
              } else if (personalSchedule.format === 'xlsx') {
                const excelContent = generateReportExcelHtml(type, reportData, personalSchedule);
                attachments.push({
                  filename: `${filenameBase}.xls`,
                  content: Buffer.from(excelContent, 'utf8').toString('base64'),
                  contentType: 'application/vnd.ms-excel'
                });
              } else if (personalSchedule.format === 'csv') {
                const csvContent = generateReportCsv(type, reportData, personalSchedule);
                attachments.push({
                  filename: `${filenameBase}.csv`,
                  content: Buffer.from(csvContent, 'utf8').toString('base64'),
                  contentType: 'text/csv'
                });
              }
            } catch (attachmentError: any) {
              const warning = `${REPORT_TYPE_LABELS[type] || type}: anexo ${personalSchedule.format} indisponível (${attachmentError?.message || 'erro de geração'})`;
              attachmentWarnings.push(warning);
              console.error(`[MES Scheduler] ${warning}`);
            }
          }
        }

        if (attachmentWarnings.length) {
          combinedHtmlBody += `
            <div style="padding:12px;border:1px solid #f59e0b;background:#fffbeb;color:#92400e;border-radius:8px;font-family:sans-serif;">
              O relatório foi entregue no corpo do e-mail. Alguns anexos não puderam ser gerados nesta execução:
              ${attachmentWarnings.map((warning) => `<div>• ${escapeHtml(warning)}</div>`).join('')}
            </div>
          `;
        }

        // Template de e-mail completo
        allAttachmentWarnings.push(...attachmentWarnings);
        return {htmlContent:wrapEmailTemplate(personalSchedule, combinedHtmlBody),attachments};


        };

        // 3. Enviar e-mails individualmente e registrar na tabela report_deliveries
        for (const rec of finalRecipients) {
          // Criar delivery inicial como queued
          const { data: delivery, error: delError } = await supabase
            .from('report_deliveries')
            .insert({
              run_id: runId,
              schedule_id: schedule.id,
              profile_id: rec.profile_id || null,
              contact_id: rec.contact_id || null,
              recipient_name_snapshot: rec.name,
              recipient_email_snapshot: rec.email,
              recipient_email_normalized: rec.email,
              status: 'queued'
            })
            .select()
            .single();

          if (delError) {
            console.error('REPORT_DELIVERY_CREATE_FAILED');
            totalFailed++;
            continue;
          }

          let htmlContent; let attachments;
          try {
            if ((rec.profile_id || rec.contact_id) && !rec.cells?.length) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
            const personalSchedule=personalReportSchedule(schedule,rec);
            const key=JSON.stringify(personalSchedule.cell_filter || []);
            if (!contentCache.has(key)) contentCache.set(key,await renderPersonalEmail(personalSchedule));
            ({htmlContent,attachments}=contentCache.get(key));
          } catch (error) {
            const failure=emailReportGenerationFailure(error);
            deliveryErrors.push(failure.error_message);
            console.error(failure.error_message);
            await supabase.from('report_deliveries').update(failure).eq('id',delivery.id);
            totalFailed++; continue;
          }
          if (rec.profile_id || rec.contact_id) {
            const fresh=await supabase.rpc('report_distribution_targets_v1',{p_schedule:schedule.id});
            const current=fresh.data?.find((p:any)=>rec.contact_id?p.contact_id===rec.contact_id:p.profile_id===rec.profile_id);
            if (fresh.error || !current || rec.cells?.some(c=>!current.cells.includes(c))) {
              const failure=emailReportGenerationFailure(new Error('REPORT_RECIPIENT_CELL_DENIED'));
              deliveryErrors.push(failure.error_message);
              await supabase.from('report_deliveries').update(failure).eq('id',delivery.id);
              totalFailed++; continue;
            }
          }
          // Enviar e-mail individual
          const sent = await sendEmail({
            recipients: [rec.email],
            subject: `[Leo Flow] ${schedule.name}`,
            html: htmlContent,
            attachments
          });

          // Atualizar status individual
          await supabase
            .from('report_deliveries')
            .update({
              status: sent.success ? 'sent' : 'failed',
              delivery_state: sent.success ? 'provider_accepted' : 'failed',
              provider: sent.provider || null,
              provider_message_id: sent.providerMessageId || null,
              provider_response: sent.providerResponse || null,
              provider_accepted: sent.accepted || [],
              error_message: sent.error || null,
              sent_at: sent.success ? new Date().toISOString() : null,
              attempt_count: 1
            })
            .eq('id', delivery.id);

          if (sent.success) {
            totalSuccess++;
          } else {
            totalFailed++;
            deliveryErrors.push(sent.error || 'O provedor de e-mail recusou a entrega.');
          }
        }

        // 4. Atualizar o status da Run
        const runStatus = totalSuccess === 0
          ? 'failed'
          : (totalFailed > 0 || allAttachmentWarnings.length > 0 ? 'partial' : 'sent');
        const runError = [
          totalFailed > 0 ? `${totalFailed} envios falharam.` : '',
          ...new Set(deliveryErrors),
          ...allAttachmentWarnings,
        ].filter(Boolean).join(' ');
        await supabase
          .from('report_schedule_runs')
          .update({
            status: runStatus,
            finished_at: new Date().toISOString(),
            last_error: runError || null
          })
          .eq('id', runId);

        // 5. Atualizar o próprio schedule (next_run_at)
        if (!schedule.test_mode) {
          const nextRun = calculateNextRun(schedule.frequency, schedule.time_local);
          await supabase
            .from('report_schedules')
            .update({
              last_sent_at: totalSuccess > 0 ? new Date().toISOString() : schedule.last_sent_at,
              next_run_at: nextRun.toISOString(),
              last_success_at: totalSuccess > 0 ? new Date().toISOString() : schedule.last_success_at,
              last_failure_at: runStatus === 'failed' ? new Date().toISOString() : schedule.last_failure_at,
              consecutive_failures: runStatus === 'failed' ? (schedule.consecutive_failures || 0) + 1 : 0,
              last_error: runError || null,
              paused_reason: null,
              updated_at: new Date().toISOString()
            })
            .eq('id', schedule.id);
        }

        const { data: runDeliveries } = await supabase
          .from('report_deliveries')
          .select('recipient_email_snapshot,delivery_state,provider,provider_message_id')
          .eq('run_id', runId);
        results.push({
          scheduleId: schedule.id,
          name: schedule.name,
          status: runStatus,
          success: totalSuccess > 0,
          accepted: totalSuccess,
          failed: totalFailed,
          error: runError || null,
          deliveries: runDeliveries || [],
          providerMessageId: runDeliveries?.[0]?.provider_message_id || null,
        });

      } catch (err: any) {
        console.error(`Erro crítico no agendamento ${schedule.id}:`, err);
        await supabase
          .from('report_schedule_runs')
          .update({
            status: 'failed',
            finished_at: new Date().toISOString(),
            last_error: err.message
          })
          .eq('id', runId);

        if (!schedule.test_mode) {
          const nextRun = calculateNextRun(schedule.frequency, schedule.time_local);
          await supabase
            .from('report_schedules')
            .update({
              next_run_at: nextRun.toISOString(),
              last_failure_at: new Date().toISOString(),
              last_error: err.message,
              consecutive_failures: (schedule.consecutive_failures || 0) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq('id', schedule.id);
        }

        results.push({ scheduleId: schedule.id, name: schedule.name, success: false, error: err.message });
      }
    }

    return new Response(JSON.stringify({ success: results.every((result: any) => result.success === true || result.status === 'skipped'), processed: results }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error: any) {
    console.error('Erro na Edge Function send-scheduled-reports:', error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});

