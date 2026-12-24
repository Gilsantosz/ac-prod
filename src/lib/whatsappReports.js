import { supabase } from '@/lib/supabaseClient';
import { runtimeEnvironment, isProductionProjectRef } from '@/lib/runtimeEnvironment';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramErrorLabels } from '@/lib/telegramReports';

export const whatsappReportTypes = [
  { value: 'daily_production', label: 'Resumo diário de produção', description: 'Produção por item e turno, supervisores e ausências com nome e motivo registrado.' },
  { value: 'production_goals', label: 'Produção e metas por célula', description: 'Produzido, meta e atingimento por célula, com totais separados por unidade.' },
  { value: 'production_alerts', label: 'Alertas produtivos', description: 'Refugo, paradas e metas sem medição, conforme os dados reais das células autorizadas.' },
  { value: 'lot_progress', label: 'Andamento dos lotes', description: 'Peças concluídas por lote, pedido e carga. Requer acesso a todas as células do setor.' },
  { value: 'system_alerts', label: 'Alertas do sistema em tempo real', realtime: true, description: 'Alertas novos a cada 15 minutos, só dos tipos e severidades escolhidos. Sem alerta novo, nada é enviado.' },
  { value: 'item_tracking', label: 'Acompanhar lote, pedido ou peça', realtime: true, description: 'Avisa a cada etapa produzida, com barra de progresso por etapa. Verificado a cada 15 minutos; só envia quando algo avança.' },
];
export const isRealtimeReportType = value => whatsappReportTypes.some(item => item.value === value && item.realtime);

export const whatsappGatewayUrl = 'https://leoflow-whatsapp-pilot.gilsantos-pereira.workers.dev';
export const whatsappStateLabels = {
  connected: 'WhatsApp conectado', connecting: 'Conectando ao WhatsApp…', recovering: 'Recuperando a conexão…',
  waiting_for_qr: 'Escaneie o QR Code para conectar', stopped: 'WhatsApp pausado', closed: 'Aguardando reconexão',
  logged_out: 'Conecte novamente pelo QR Code', wrong_number: 'Use o número autorizado para esta conexão',
  setup_error: 'A conexão precisa de um ajuste', update_required: 'A conexão precisa ser atualizada', restricted: 'Conexão temporariamente restrita',
};
export const whatsappDeliveryLabels = { preview: 'Prévia preparada', queued: 'Na fila', sending: 'Enviando', sent: 'Enviado pelo serviço', unknown: 'Envio a confirmar no WhatsApp', expired: 'Prazo expirado', blocked: 'Não enviado' };
const errors = {
  ...telegramErrorLabels,
  REPORT_TYPE_INVALID: 'Escolha um dos tipos de relatório disponíveis.',
  REPORT_TYPE_UNAVAILABLE: 'Este tipo de relatório ainda não está disponível no serviço. Atualize e tente novamente.',
  REPORT_PREVIEW_INVALID: 'Não foi possível conferir os dados deste relatório. Gere uma nova prévia.',
  REPORT_RECIPIENT_DENIED: 'O destinatário não está disponível para envios neste setor. Confira o cadastro e as permissões.',
  WORKSPACE_ACCESS_DENIED: 'Seu acesso ao setor mudou. Selecione novamente o setor.',
  AUTH_REQUIRED: 'Sua sessão expirou. Entre novamente para continuar.',
  WHATSAPP_NOT_CONNECTED: 'Aguarde o WhatsApp ficar conectado antes de enviar.',
  REPORT_GATEWAY_UNAVAILABLE: 'Não foi possível consultar a conexão do WhatsApp. Tente novamente.',
  REPORT_RECIPIENT_PAUSED: 'O recebimento automático deste contato está pausado. Confira o cadastro do contato.',
  REPORT_RECIPIENT_CHANGED: 'O telefone do contato mudou. Gere uma nova prévia antes de enviar.',
  REPORT_SOURCE_CHANGED: 'O relatório ou suas permissões mudaram. Confira uma nova prévia antes de enviar.',
  REPORT_PREVIEW_EXPIRED: 'A prévia expirou após 15 minutos. Gere uma nova prévia.',
  REPORT_PREVIEW_LIMIT: 'Há muitas prévias recentes. Aguarde a expiração das anteriores antes de gerar novas.',
  REPORT_DAILY_LIMIT: 'O limite operacional de 500 relatórios em 24 horas foi atingido. Confira os envios antes de ampliar esse limite.',
  REPORT_TEXT_TOO_LARGE: 'O relatório completo excedeu o tamanho permitido para uma mensagem. Nenhum conteúdo foi cortado ou enviado.',
  REPORT_MESSAGE_TOO_LONG: 'A listagem completa de lotes, pedidos e cargas excedeu o tamanho permitido. Nenhum pedido foi omitido e a mensagem não foi enviada.',
  REPORT_LOT_FULL_SCOPE_REQUIRED: 'O andamento dos lotes reúne o setor inteiro. Selecione todas as células e um destinatário autorizado a recebê-las.',
  REPORT_LOT_REPORT_TOO_LARGE: 'A base de lotes excedeu o limite deste relatório. Nenhum total parcial foi apresentado.',
  REPORT_LOT_SOURCE_INCOMPLETE: 'Não foi possível conferir toda a base de peças e pedidos. Atualize os dados antes de gerar o andamento dos lotes.',
  IDEMPOTENCY_CONFLICT: 'Esta solicitação já foi usada em outra prévia. Atualize a prévia para continuar.',
};

export async function whatsappReportAction(action, body = {}) {
  const captured = getWorkspaceContext();
  if (!captured || !isProductionProjectRef(runtimeEnvironment.projectRef)) throw workspaceError();
  const { data: { session } } = await supabase.auth.getSession();
  if (captured.generation !== getWorkspaceContext()?.generation) throw workspaceError();
  if (!session?.access_token) throw new Error(errors.AUTH_REQUIRED);
  const response = await fetch(`${whatsappGatewayUrl}/reports/${action}`, {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${session.access_token}`, apikey: runtimeEnvironment.supabaseAnonKey,
      'x-client-info': `acprod-workspace/1/${captured.id}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (captured.generation !== getWorkspaceContext()?.generation) throw workspaceError();
  if (!response.ok || data.success !== true) throw Object.assign(new Error(errors[data.error] || 'Não foi possível concluir esta ação no WhatsApp.'), { code: data.error });
  return data;
}
