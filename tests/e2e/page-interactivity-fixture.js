import { expect } from 'playwright/test';
import { choosePcpSector, LSM, pcpFixture } from './pcp-fixture';
import { batchManifest } from '../admin-completion-metrics/partition-fixtures.mjs';
import { newDailyReport } from '../../supabase/functions/_shared/productionReports/manualDailyReport.js';

// Empty, valid datasets exercise the real pages, providers, routing, lazy chunks
// and shared controls. Rich piece/printing/import semantics remain in their
// dedicated component and database suites; this fixture does not simulate them.
export const PAGE_ROUTES = [
  ['/', 'Painéis de Produtividade'], ['/quiosque', /Leo Madeiras/],
  ['/central-turno', 'Central do Turno'], ['/resumo-diario', 'Resumo Diário'], ['/relatorio-producao-manual', 'Relatório de produção manual'], ['/oee', /OEE/], ['/qualidade/controle-estatistico/oee', /OEE/], ['/entrada', 'Apontamento MES'],
  ['/ocorrencias', /Ocorrências/], ['/celulas-metas', 'Capacidade'], // aba Células, máquinas e metas
  ['/setores', 'Setores'], ['/gamificacao', 'Gamificação'], ['/operadores', 'Gestão de Operadores'],
  ['/pessoas-capacidade', 'Pessoas e capacidade'], ['/pessoas-analise', 'Análise de pessoas'], ['/ferias', 'Férias e planejamento'],
  ['/calendario-pessoas', 'Calendário de pessoas'], ['/ausencias', 'Ausências'],
  // /capacidade-pessoas é o endereço antigo de "Capacidade e cobertura": abre a página Capacidade.
  ['/capacidade-pessoas', 'Capacidade'], ['/capacidade-turno', 'Capacidade'], ['/usuarios', 'Usuários'],
  ['/envio-relatorios', 'Envio de relatórios'], ['/relatorios', 'Relatórios Analíticos'],
  ['/ia-operacional', 'Leo Flow Copilot Industrial'], ['/rastreabilidade', 'Kanban'],
  ['/consulta-pedidos', 'Consulta de Lotes e Pedidos'], ['/consulta-mobile', 'Localizar peça'],
  ['/consulta-mobile/guia', 'Guia da peça'],
  ['/etiquetas-salvas', 'Etiquetas salvas'], ['/pcp', 'PCP / Retaguarda'], ['/pcp/historico', 'Histórico de importações'],
  ['/carregamento', 'Carregamento'],
  ['/coleta', 'Coleta / Bipagem'], ['/alertas-mes', 'Alertas MES Chão de Fábrica'],
  ['/alertas-mes/dashboard', 'Dashboard de Alertas MES'], ['/reposicao', 'Reposição MES'],
  ['/reposicao/posto', 'Posto de Reposição'], ['/qualidade', /Qualidade/],
  ['/rotas-produtivas', 'Rotas Produtivas MES'], ['/marcenaria', 'Marcenaria'],
  ['/integridade-lote', 'Painel de Integridade de Lote'],
  ['/acompanhamento-lotes', 'Acompanhamento e Previsão de Lotes'],
  ['/configuracoes', 'Configurações'], ['/automacoes','Alertas e automações'],
  ['/logs-sistema','Logs do Sistema'], ['/downloads-backups','Downloads & Backups'], ['/backups','Downloads & Backups'], ['/logs-integridade','Logs de Integridade e Rastreabilidade'],
  ['/qualidade/controle-estatistico','Controle Estatístico'], ['/qualidade/nao-conformidades','Não Conformidades & 5W2H'], ['/relatorio-operacional','Prévia do relatório operacional'],
];
export const PUBLIC_ROUTES = ['/login', '/forgot-password', '/reset-password', '/guia-montagem'];
export const STANDBY_ROUTES = ['/baixa-manual', '/embalagem', '/expedicao', '/rastreabilidade/embalagem', '/rastreabilidade/expedicao'];
export const REDIRECT_ROUTES = [
  ['/register','/login'],['/painel','/'],['/coleta-rastreabilidade','/entrada?modo=coleta'],
  ['/analise-paradas','/ocorrencias'],['/analise-tendencia','/relatorios?tab=trend'],
  ['/metas','/celulas-metas'],['/celulas','/celulas-metas'],
  ['/rastreabilidade/kanban','/rastreabilidade?tab=kanban'],['/rastreabilidade/buscar','/rastreabilidade?tab=search'],
  ['/rastreabilidade/historico','/rastreabilidade?tab=timeline'],['/rastreabilidade/marcenaria','/marcenaria'],
  ['/rastreabilidade/embalagem','/'],['/rastreabilidade/expedicao','/'],
  ['/rastreabilidade/alertas','/alertas-mes'],['/integracoes/promob/historico','/pcp/historico'],['/pcp/importar','/pcp?tab=import'],
  ['/pcp/ordens','/pcp?tab=orders'],['/pcp/logs','/pcp?tab=logs'],
  ['/pcp/backups','/pcp?tab=backup'],['/pcp/configuracoes','/pcp?tab=settings'],['/baixa-manual','/'],['/embalagem','/'],['/expedicao','/'],['/embalagem/carregamento','/carregamento'],['/mes','/'],
  ['/integracoes/promob','/pcp'],['/ordens-producao','/pcp?tab=orders'],
  ['/coleta-codigo-rfid','/coleta'],['/entrada-manual','/'],['/lancamento-manual','/'],['/pcp/manual','/'],
];

const arrays = ['employees','employments','employers','calendars','allocations','schedules','skills',
  'employee_skills','vacation_periods','vacations','absences','capacity_models','scenarios'];
const json = (route, value, status = 200) => route.fulfill({ status, contentType: 'application/json',
  headers: { 'content-range': Array.isArray(value) ? (value.length ? `0-${value.length - 1}/${value.length}` : '*/0') : '0-0/1',
    'access-control-expose-headers': 'content-range' }, body: JSON.stringify(value) });

export async function localNetworkFence(page, baseURL) {
  const origin = new URL(baseURL);
  expect(['localhost','127.0.0.1','[::1]']).toContain(origin.hostname);
  const blocked = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin.origin) return route.continue();
    // Supabase is handled by the later registered fixture, never by the network.
    blocked.push({ origin: url.origin, pathname: url.pathname });
    return route.abort();
  });
  await page.routeWebSocket('**/*', socket => socket.close());
  return { blocked };
}

export async function pageInteractivityFixture(page, baseURL, { selectSector = true } = {}) {
  const fence = await localNetworkFence(page, baseURL);
  const state = await pcpFixture(page);
  const businessWrites = [];
  const extraReads = [];
  await page.route('**://*.supabase.co/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const name = url.pathname.split('/').pop();
    const isRpc = url.pathname.includes('/rpc/');
    const args = request.method() === 'POST' ? request.postDataJSON() : {};
    if (url.pathname.includes('/functions/v1/')) {
      if (name === 'telegram-reports' && args.action === 'state') return json(route,{
        success:true,sector:{id:LSM,name:'LSM'},configured:false,tokenVersion:0,capacityConfirmed:false,
        canConfigureBot:false,recipients:[],contacts:[],groups:[],destinations:[],schedules:[],runs:[],
      });
      // Prévia ao vivo do formulário de envio: só leitura, não salva nem envia.
      if (name === 'telegram-reports' && args.action === 'preview_draft') return json(route,{
        success:true,productiveDate:'2026-10-08',example:false,charts:[],skipReason:null,parts:[{index:0,kind:'text',text:'📊 *RELATÓRIO DE PRODUÇÃO*'}],
      });
      // Leitura da situação do backup anual (Reposição): só conta linhas e procura a cópia no Drive.
      // Sem Drive configurado a página não dispara o backup; a operação 'backup' continua proibida abaixo.
      if (name === 'replacement-history-backup' && args?.operation === 'status') return json(route,{
        success:true,current_year:2026,drive:'not_configured',folder:null,
        years:[{year:2025,rows:0,complete_year:true,file:null},{year:2026,rows:0,complete_year:false,file:null}],
      });
      businessWrites.push({name,method:request.method(),action:args?.action});
      return json(route,{code:'SMOKE_MUTATION_DENIED',message:'Function mutation forbidden in route smoke.'},403);
    }
    if (isRpc) {
      // Page reads must record activity. The base fixture acknowledges that
      // isolated audit write; operational writes remain forbidden below.
      if (name === 'record_client_activity_v1') return route.fallback();
      // This dual-purpose RPC reads when p_body is null. Its write form stays
      // behind the mutation fence below, including on the newly visible page.
      if (name === 'manual_daily_report_v1' && args.p_body == null) return json(route, {
        sector_id: LSM, date: args.p_date, report: newDailyReport(args.p_date, []),
        revision: 0, can_write: false, cells: [], machines: [], people: [], leaves: [], supervisors: [], preferences: {},
      });
      if (name === 'saved_piece_labels_v1' && args.p_action === 'list') return json(route, {
        sector_id: LSM, rows: [], has_more: false, format: { width_mm: 105, height_mm: 90 },
        saved_count: 0, shared_count: 0, removed_count: 0,
      });
      if (name === 'get_replacement_kpis_v1') return json(route, { version: 1, complete: true,
        as_of: '2026-10-20T15:00:00Z', total: 0, active: 0, closed: 0, requested: 0,
        underReview: 0, approved: 0, released: 0, inProduction: 0, completed: 0,
        cancelled: 0, delayed: 0, completedHours: 0, avgHours: 0 });
      extraReads.push(name);
      if (['can_view_order_consultation','current_profile_has_global_cell_access'].includes(name)) return json(route,true);
      if (name === 'get_dashboard_external_completion_metrics_v1') return json(route,{ version:1, entries:[],cutting:[],coverage:{},warnings:[] });
      if (name === 'get_dashboard_external_completion_manifest_v2') return json(route,batchManifest({
        from:args.p_from,to:args.p_to,sectorId:request.headers()['x-client-info']?.replace('acprod-workspace/1/','')||LSM,batchIds:[],
      }));
      if (name === 'get_mes_dashboard_summary_v1') return json(route,{ complete:true,groups:[] });
      if (name === 'get_shift_machine_status_v1') return json(route,{ version:1, date:args.p_date, machines:[], events:[], downtimes:[] });
      if (name === 'get_shift_center_summary_v1') return json(route,{ version:1, date:'2026-10-20', as_of:'2026-10-20T15:00:00Z', lots:[],
        replacements:{ open:0, delayed:0, oldest_at:null, by_lot:[], by_cell:[] }, quality:{ open:0, critical:0, overdue:0 }, collection:[],
        downtime:{ occurrences:0, occurrence_minutes:0, entries_with_downtime:0, entry_minutes:0 } });
      if (name === 'get_hr_workspace_v1') return json(route,{
        sector_id: LSM, from:args.p_from, to:args.p_to, complete:true,timezone:'America/Sao_Paulo',
        updated_at:'2026-10-20T12:00:00Z',config:{pilot_enabled:true,official_approvals_enabled:false},
        permissions:{view_capacity:true,manage_hr_records:false,manage_schedules:false,approve_vacations:false,export_capacity:true},
        cells:[], ...Object.fromEntries(arrays.map(key => [key,[]])),
      });
      if (name === 'get_people_lsm_source_v1') return json(route,{complete:true,rows:[],state:'empty'});
      // Motor de capacidade: leituras com nome cap_* (não são escrita).
      if (name === 'get_capacity_engine_release_state') return json(route,{ schema_ready:true, migration_version:'20261211200000',
        release_version:'20261211_capacity_engine_absences_v3' });
      if (name === 'cap_setup_state_v1') return json(route,{ sector_id:request.headers()['x-client-info']?.replace('acprod-workspace/1/','')||LSM,
        permissions:{view:true,manage:false,approve:false,configure:false}, configured:false, settings:null, shift_templates:[],
        machine_types:[], machines:[], operators:[], skills:[], staffing:[], proposal:{shift_templates:[],staffing:[]} });
      if (['cap_board_v1','cap_calendar_v1','cap_simulate_v1'].includes(name)) return json(route,{ date:args.p_date, shift_code:args.p_shift_code,
        pieces_per_cover:380, machines:[], stages:[], bottleneck:null, line_capacity:null, line_covers:null, suggestions:[], days:[], absences:[] });
      // Reserva de vez do diagnóstico de alertas: coordenação, não dado de negócio.
      // "false" = outra aba já diagnosticou; a tela só lê os alertas gravados.
      if (name === 'claim_mes_alert_diagnostic_v1') return json(route,false);
      if (!/^(get_|list_|can_|has_|current_|resolve_|search_)/.test(name)) {
        businessWrites.push({ name, method:request.method() });
        return json(route,{code:'SMOKE_MUTATION_DENIED',message:'Business mutation forbidden in route smoke.'},403);
      }
    } else if (url.pathname.includes('/rest/v1/') && !['GET','HEAD'].includes(request.method())) {
      businessWrites.push({ name, method:request.method() });
      return json(route,{code:'SMOKE_MUTATION_DENIED',message:'Business mutation forbidden in route smoke.'},403);
    }
    return route.fallback();
  });
  if (selectSector) await choosePcpSector(page,LSM);
  return { ...state, ...fence, businessWrites, extraReads };
}
