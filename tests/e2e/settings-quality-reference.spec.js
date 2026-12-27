import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

// Synthetic identities/data only. Every backend request is intercepted; external
// sends, integrations, backups and diagnostics are never executed in this audit.
const phase = process.env.DESIGN_QA_PHASE || 'after';
const out = `docs/design-revision/evidence/settings-quality/${phase}`;
const now = new Date().toISOString();
const day = now.slice(0, 10);
const settings = { id: 'session', default_timeout_minutes: 30, warning_seconds: 60, role_timeouts: { operator: 20 }, cell_timeouts: {}, sectors: [], version: 1 };
const rules = [
  { id: 'rule-native', name: 'Peças paradas · Corte', native_key: 'retention_cut', kind: 'retention', stage: 'cut', cell: '', threshold_minutes: 240, threshold_count: 1, window_minutes: 60, grace_days: 0, severity: 'warning', active: true, use_priority: false, revision: 1 },
  { id: 'rule-custom', name: 'Reposição pendente', kind: 'pending_replacement', cell: '', threshold_minutes: 60, threshold_count: 1, window_minutes: 60, grace_days: 0, severity: 'critical', active: false, use_priority: true, revision: 1 },
];
const nc = Array.from({ length: 4 }, (_, i) => ({ id: `nc-${i}`, nc_code: `NC-SINT-${i+1}`, defect_id: 'defect-1', defect_name: i % 2 ? 'Risco na pintura' : 'Furo fora de medida', six_m_category: 'Máquina', quantity: i + 1, severity: i ? 'medium' : 'critical', status: ['open','analysis','contained','closed'][i], disposition: ['rework','scrap','replacement','hold'][i], lot_code: 'LOTE-SINT-01', order_number: `PED-${100+i}`, customer_name: 'Cliente sintético', cell_name: 'Corte LSM', operator_name: `Operador sintético ${i+1}`, piece_uid: `1009000${i}`, created_at: now, detected_at: now, notes: 'Dados isolados de validação visual.' }));
const action = { id: 'action-1', nonconformity_id: 'nc-0', action_type: 'corrective', what: 'Ajustar broca e refazer as furações das peças afetadas', why: 'Desgaste da broca', how: 'Substituir ferramenta e validar medidas em cinco peças', where_location: 'Furação', who_owner_name: 'Operador sintético', when_deadline: now, status: 'in_progress', efficacy_verified: false, how_much: 25 };
const alerts = Array.from({ length: 6 }, (_, i) => ({ id: `alert-${i}`, signature: `${['stuck_pieces_group','collection_error','pending_replacement'][i%3]}:synthetic-${i}`, message: i % 2 ? 'Pendência sintética na sequência produtiva.' : 'Peças aguardando confirmação da etapa.', cell: ['Corte','Bordo','Usinagem'][i%3], severity: i % 2 ? 'warning' : 'critical', resolved: i > 3, triggered_at: now, created_at: now, metadata: { type: ['stuck_pieces_group','collection_error','pending_replacement'][i%3], general_lot_code: 'LOTE-SINT-01', order_number: `PED-${i+1}`, customer_name: 'Cliente sintético', piece_count: i+1 } }));
const schedule = { id: 'schedule-1', name: 'Resumo produtivo sintético', channel: 'telegram', time_local: '08:00:00', frequency: 'daily', period_mode: 'current_day', shift_filter: ['1º Turno'], cell_filter: [], telegram_destination_id: 'destination-1', enabled: false, recipient_profile_ids: [], recipient_contact_ids: [], recipient_group_ids: [], next_run_at: now, report_types: ['daily_production'], report_type: 'daily_production', format: 'email_html' };
const destination = { id: 'destination-1', name: 'Grupo sintético de produção', chat_id: '-100000000', active: false, verified_at: null, tested_at: null };
const telegram = { configured: true, canConfigureBot: false, capacityConfirmed: false, sector: { id: LSM, name: 'LSM' }, schedules: [schedule], restrictedSchedules: [], destinations: [destination], runs: [], groups: [], recipients: [], contacts: [] };

async function install(page) {
  const blocked = [];
  await page.route('**/*', route => ['127.0.0.1', 'localhost', 'uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  await page.route('**/rest/v1/**', async route => {
    const req = route.request(), url = new URL(req.url()), raw = url.pathname.split('/').pop(), name = raw.replace(/^ws_data_/, '');
    const respond = data => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': `0-${Array.isArray(data) ? Math.max(0,data.length-1) : 0}/${Array.isArray(data) ? data.length : 1}`, 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(data) });
    if (name === 'system_settings') return respond(settings);
    if (name === 'current_profile_has_global_cell_access') return respond(false);
    if (name === 'get_mes_alert_configuration_v1') return respond({ complete: true, count: rules.length, rules, rules_version: 'synthetic-v1' });
    if (name === 'get_mes_dashboard_summary_v1') return respond({ complete: true, groups: alerts });
    if (name === 'get_mes_dashboard_alerts_v1' || name === 'alert_logs') return respond(alerts);
    if (name === 'quality_nonconformities') return respond(nc);
    if (name === 'quality_actions') return respond([action]);
    if (name === 'quality_defect_catalog') return respond([{ id: 'defect-1', name: 'Furo fora de medida', six_m_category: 'Máquina', active: true }]);
    if (name === 'production_stage_readings') return respond(Array.from({ length: 14 }, (_, i) => ({ id: `reading-${i}`, piece_id: `piece-${i}`, status: i % 6 ? 'approved' : 'rejected', step_name: 'Corte', cell_name: 'Corte LSM', quantity: 1, created_at: new Date(Date.now() - (i%7)*86400000).toISOString() })));
    if (name === 'system_audit_logs' && url.searchParams.has('id')) { const detail = { id: 'log-0', page: 'Relatórios de Produção', device_id: 'Dispositivo sintético', metadata: { message: 'Relatório gerado com sucesso no recorte autorizado.' }, old_value: null, new_value: { revision: 2 } }; return respond(req.headers().accept?.includes('object+json') ? detail : [detail]); }
    if (name === 'system_audit_logs') return respond(Array.from({ length: 8 }, (_, i) => ({ id: `log-${i}`, created_at: now, user_name: `Colaborador sintético ${i+1}`, user_email: `fixture-${i}@example.test`, action: ['login','report_export','backup_download','production_create'][i%4], entity: ['Sistema','Relatório','Backup','Produção'][i%4], entity_label: 'Recorte sintético', success: i !== 3 })));
    if (name === 'production_collection_events') return respond(Array.from({ length: 8 }, (_, i) => ({ id: `event-${i}`, created_at: now, processed_at: now, date: day, lot_code: 'LOTE-SINT-01', piece_code: `1009000${i}`, raw_value: `1009000${i}`, cell_name: 'Corte LSM', operator_name: `Operador sintético ${i+1}`, shift: '1º Turno', result_status: ['approved','duplicated','blocked'][i%3], status: 'synced', reader_type: 'keyboard_barcode', error_message: i%3 ? 'Conferência da leitura e sequência necessária.' : 'Peça confirmada na etapa autorizada.' })));
    if (name === 'backup_files') return respond(Array.from({ length: 5 }, (_, i) => ({ id: `backup-${i}`, file_name: `Backup_sintetico_${i+1}.${['xml','json','pdf','xlsx','zip'][i]}`, file_type: ['xml','json','pdf','xlsx','zip'][i], file_size: 1048576*(i+1), generated_at: now, expires_at: '2027-11-02T12:00:00Z', status: 'available', external_storage_provider: i%2 ? 'google_drive' : null, external_sync_status: i%2 ? 'synced' : null, production_orders: { order_code: `PED-${i+1}`, customer_name: 'Cliente sintético' }, production_lots: { lot_code: 'LOTE-SINT-01' } })));
    if (name === 'backup_policies') return respond([{ id: 'policy-1', name: 'Importação de ordens', backup_type: 'productive', frequency: 'on_import', enabled: true, retention_years: 1, storage_bucket: 'productive-backups', include_xml: true, include_json: true, include_logs: true }]);
    if (name === 'pcp_integration_settings') return respond({ id: 'drive-1', integration_type: 'google_drive', enabled: false, folder_path: 'LeoFlow / Backups', drive_folder_id: '', last_sync_at: null, last_sync_status: null, last_sync_error: null });
    if (name === 'automation_rules') return respond([{ id: 'automation-1', name: 'Produtividade abaixo da meta', metric: 'efficiency', operator: 'lt', threshold: 80, cell: 'Corte LSM', action: 'alert', active: false }]);
    if (name === 'report_schedules') return respond([{ ...schedule, channel: 'email' }]);
    if (name === 'occurrences') return respond([{ id: 'occurrence-1', date: day, reason: 'Manutenção', cell: 'Corte LSM', shift: '1º Turno', duration: 35, minutes: 35, notes: 'Ocorrência sintética.' }]);
    if (['mes_alert_rules','save_system_settings','save_quality_action'].includes(name) || ['PATCH','DELETE'].includes(req.method())) { blocked.push({ name, method: req.method() }); return respond({ message: 'Writes blocked by visual fixture' }); }
    return route.fallback();
  });
  await page.route('**/functions/v1/telegram-reports', async route => {
    const body = route.request().postDataJSON()?.body || route.request().postDataJSON() || {};
    if (body.action === 'state') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(telegram) });
    if (body.action === 'preview' || body.action === 'preview_test') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, run: { id: 'run-1', status: 'preview', report_snapshot: { revision: 1, productiveDate: day } }, deliveries: [{ id: 'delivery-1', destination_snapshot: destination, telegram_parts: [{ index: 0, text: `Relatório sintético de produção\nData ${day}\nCorte: 120 peças\nBordo: 95 peças\nTotal: 215 peças`, state: 'pending' }] }] }) });
    // Prévia ao vivo do formulário: só leitura, não salva nem envia.
    if (body.action === 'preview_draft') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, productiveDate: day, example: false, charts: [], skipReason: null, parts: [{ index: 0, kind: 'text', text: '📊 *RELATÓRIO DE PRODUÇÃO*\nSetor: LSM\n▪️ *Corte*\n  2º Turno: 120 peças' }] }) });
    blocked.push({ name: 'telegram-reports', action: body.action });
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Visual proof blocks external actions' }) });
  });
  await choosePcpSector(page, LSM);
  return blocked;
}

for (const [width, theme] of [[1440,'light'],[390,'dark']]) test(`settings-quality reference ${phase} ${width} ${theme}`, async ({page}) => {
  test.setTimeout(240000);
  page.setDefaultTimeout(20000);
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(theme => localStorage.setItem('theme',theme),theme);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  console.log('QA_START', phase, width);
  const blocked=await install(page);
  console.log('QA_AUTH_READY', phase, width);
  await mkdir(out,{recursive:true});const captures=[];
  async function shot(name) {
    await page.waitForTimeout(500);
    const path=`${out}/${name}-${width}-${theme}.png`;
    await page.screenshot({path,fullPage:true,animations:'disabled'});
    const geometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(width+1);
    captures.push({name,path,...geometry});
  }
  await page.goto('configuracoes');console.log('QA_SETTINGS_OPEN',phase,width);await page.getByLabel('Tempo sem atividade').waitFor();await shot('settings-general');
  for(const tab of ['Por perfil','Por célula','Setores']){await page.getByRole('tab',{name:tab,exact:true}).click();await shot(`settings-${tab==='Por perfil'?'roles':tab==='Por célula'?'cells':'sectors'}`);}
  await page.getByRole('tab',{name:'Logs do Sistema',exact:true}).click();await page.getByText('Colaborador sintético 1',{exact:true}).waitFor();await shot('system-logs');await page.getByText('Colaborador sintético 1',{exact:true}).click();await page.getByText('Relatório gerado com sucesso no recorte autorizado.',{exact:true}).waitFor();await shot('system-logs-expanded');
  await page.getByRole('tab',{name:'Logs de Integridade',exact:true}).click();await page.getByRole('table').waitFor();await shot('integrity-logs');
  await page.getByRole('tab',{name:'Backups & Drive',exact:true}).click();await page.getByText('Backup_sintetico_1.xml',{exact:true}).waitFor();await shot('backups-files');
  for(const tab of ['Políticas','Google Drive']){await page.getByRole('tab',{name:tab,exact:true}).click();await shot(`backups-${tab==='Políticas'?'policies':'drive'}`);}
  await page.getByRole('tab',{name:'Alertas e automações',exact:true}).click();await page.getByRole('button',{name:'Editar Peças paradas · Corte',exact:true}).waitFor();await shot('automations-list');await page.getByRole('button',{name:'Editar Peças paradas · Corte',exact:true}).click();
  const ruleEditor = page.getByRole('region',{name:'Editor da regra MES',exact:true});
  if(phase !== 'before') await ruleEditor.getByText('Parâmetros avançados',{exact:true}).click();
  await expect(page.getByLabel('Tempo limite (minutos)',{exact:true})).toBeVisible();
  await shot('automations-editor');
  if(await page.getByRole('dialog').count())await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  await page.getByRole('tab',{name:'Automações de apontamentos',exact:true}).click();await page.getByLabel('Nome da regra',{exact:true}).waitFor();await shot('automations-production');
  await page.goto('qualidade');await page.getByRole('navigation',{name:'Áreas da qualidade'}).getByRole('link',{name:/Não Conformidades.*5W2H/}).click();await page.getByText('NC-SINT-1',{exact:true}).waitFor();
  if (phase === 'after') {
    // A data final já abre no dia atual. Observe a consulta antes de alterar o início.
    const filtered = page.waitForResponse(response => {
      const url = new URL(response.url());
      const limits = url.searchParams.getAll('created_at');
      return /\/(?:ws_data_)?quality_nonconformities$/.test(url.pathname) &&
        limits.some(value => value.startsWith(`gte.${day}`)) &&
        limits.some(value => value.startsWith(`lte.${day}`));
    });
    await page.getByLabel('Data inicial da qualidade').fill(day);
    await page.getByLabel('Data final da qualidade').fill(day);
    expect((await filtered).ok()).toBe(true);
  }
  await shot('quality-ncs');
  const details=page.getByRole('button',{name:'Detalhes da NC NC-SINT-1',exact:true});if(await details.count())await details.click();else await page.getByText('NC-SINT-1',{exact:true}).locator('xpath=ancestor::div[contains(@class,"space-y-3")][1]').getByRole('button').first().click();await shot('quality-nc-expanded');
  await page.getByRole('button',{name:'Nova Ação 5W2H',exact:true}).click();await page.getByRole('dialog').waitFor();await shot('quality-5w2h');await page.keyboard.press('Escape');
  await page.getByRole('navigation',{name:'Áreas da qualidade'}).getByRole('link',{name:/Controle Estatístico/}).click();await shot('quality-spc');await page.getByRole('navigation',{name:'Áreas da qualidade'}).getByRole('link',{name:/Catálogo 6M/}).click();await shot('quality-catalog');
  await page.goto('alertas-mes/dashboard');await page.getByText('Últimos alertas MES',{exact:true}).waitFor();await shot('alerts-dashboard');
  await page.goto('alertas-mes');await page.getByRole('heading',{name:'Alertas MES Chão de Fábrica'}).waitFor();await shot('alerts-center');
  await page.goto('ocorrencias');await page.getByRole('heading',{name:'Ocorrências e Paradas'}).waitFor();await shot('occurrences');
  await page.goto('gamificacao');await page.getByRole('heading',{name:'Gamificação'}).waitFor();await shot('gamification');
  await page.goto('envio-relatorios?tab=schedules&channel=telegram');await page.getByRole('button',{name:'Ver relatório e enviar',exact:true}).waitFor();await shot('reports-telegram');await page.getByRole('button',{name:'Ver relatório e enviar',exact:true}).click();await page.getByRole('dialog',{name:'Prévia do relatório',exact:true}).waitFor();await shot('reports-telegram-preview-dialog');await page.keyboard.press('Escape');await shot('reports-telegram-preview');
  await page.getByRole('tab',{name:'E-mail',exact:true}).click();await page.getByRole('button',{name:'Novo envio por e-mail',exact:true}).waitFor();await shot('reports-email');await page.getByRole('tab',{name:'WhatsApp',exact:true}).click();await shot('reports-whatsapp');
  for(const tab of ['Destinatários','Grupos de contatos','Histórico','Diagnósticos']){await page.getByRole('tab',{name:tab,exact:true}).click();await shot(`reports-${tab==='Destinatários'?'contacts':tab==='Grupos de contatos'?'groups':tab==='Histórico'?'history':'diagnostics'}`);}
  expect(blocked).toEqual([]);expect(errors).toEqual([]);
  await writeFile(`${out}/results-${width}-${theme}.json`,JSON.stringify({phase,width,theme,captures,blocked,errors},null,2));
});
