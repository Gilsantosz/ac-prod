export function localCalendarDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const RESULTS = {
  approved: { label: 'Aprovado', tone: 'success', message: 'Leitura confirmada na etapa autorizada.' },
  rejected: { label: 'Reprovado', tone: 'danger', message: 'Peça reprovada na leitura.' },
  blocked: { label: 'Bloqueado', tone: 'danger', message: 'Leitura bloqueada. Confira o registro.' },
  duplicated: { label: 'Duplicado', tone: 'warning', message: 'Leitura já registrada anteriormente.' },
  not_found: { label: 'Não localizado', tone: 'warning', message: 'Código não localizado no cadastro de peças.' },
  pending: { label: 'Pendente', tone: 'neutral', message: 'Aguardando confirmação do processamento.' },
  queued: { label: 'Na fila', tone: 'neutral', message: 'Leitura aguardando processamento.' },
  failed: { label: 'Falha', tone: 'danger', message: 'Não foi possível confirmar a leitura.' },
  error: { label: 'Erro', tone: 'danger', message: 'Erro no processamento da leitura.' },
  ignored: { label: 'Ignorado', tone: 'warning', message: 'Evento não aplicado à produção.' },
};

export function integrityLogPresentation(log = {}) {
  const code = log.result_status || log.status;
  const state = RESULTS[code] || { label: code || 'Sem confirmação', tone: 'neutral', message: 'O registro não informa o resultado da validação.' };
  return { ...state, message: log.error_message || state.message };
}

export function readerLabel(type) {
  return ({ keyboard_barcode: 'Leitura de código', barcode: 'Código de barras', camera: 'Leitura por câmera', qr_camera: 'Leitura por câmera', rfid: 'Leitura RFID', manual: 'Entrada manual' })[type] || type || 'Leitura de peça';
}

export function systemLogSearchFilter(value) {
  const term = String(value || '').trim().replace(/[,()%]/g, ' ').replace(/\s+/g, ' ');
  if (!term) return '';
  const filters = [`user_email.ilike.%${term}%`, `user_name.ilike.%${term}%`, `entity_id.ilike.%${term}%`, `entity_label.ilike.%${term}%`];
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(term)) filters.push(`id.eq.${term}`);
  return filters.join(',');
}
