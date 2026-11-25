import { STAGE_LABELS, canonicalStep } from '@/lib/orderConsultationModel.mjs';
import { REPLACEMENT_STATUS_LABELS } from '@/lib/replacementService';

// Textos operacionais da Integridade do lote. Códigos desconhecidos continuam
// visíveis (nunca somem), apenas sem tradução.
const PIECE_STATUS = {
  planned: 'Planejada', pending: 'Pendente', waiting: 'Aguardando', in_progress: 'Em produção', in_production: 'Em produção',
  completed: 'Concluída', approved: 'Aprovada', finished: 'Concluída', ready: 'Pronta', blocked: 'Bloqueada',
  rejected: 'Reprovada', rework: 'Em retrabalho', rework_pending: 'Retrabalho pendente', rework_in_progress: 'Em retrabalho',
  rework_approved: 'Retrabalho aprovado', replacement_requested: 'Reposição solicitada',
  replacement_in_production: 'Reposição em fabricação', replaced: 'Substituída', cancelled: 'Cancelada', canceled: 'Cancelada',
  separated: 'Separada', packed: 'Embalada', shipped: 'Expedida',
};
const REWORK_STATUS = { none: 'Sem retrabalho', pending: 'Pendente', in_progress: 'Em andamento', approved: 'Aprovado', completed: 'Concluído', rejected: 'Reprovado', cancelled: 'Cancelado' };
const PIECE_REPLACEMENT_STATUS = { none: 'Sem reposição', requested: 'Solicitada', in_production: 'Em fabricação', completed: 'Concluída', cancelled: 'Cancelada' };
const RESULT_STATUS = {
  approved: 'Aprovada', accepted: 'Aceita', ok: 'Aceita', success: 'Aceita', synced: 'Registrada', processed: 'Registrada',
  blocked: 'Bloqueada', rejected: 'Reprovada', duplicated: 'Duplicada', duplicate: 'Duplicada', ignored: 'Ignorada',
  error: 'Erro', pending: 'Pendente', processing: 'Processando', out_of_flow: 'Fora de fluxo', not_found: 'Peça não encontrada',
};
const READER_TYPE = {
  keyboard_barcode: 'Leitor de código de barras', barcode: 'Código de barras', camera: 'Câmera', camera_barcode: 'Câmera',
  rfid: 'RFID', manual: 'Manual', keyboard: 'Digitação', mobile: 'Celular', qr: 'QR code', qrcode: 'QR code',
};

const key = value => String(value ?? '').trim().toLowerCase();
const fallback = value => (value == null || String(value).trim() === '' ? '—' : String(value));

export const stageLabel = value => {
  if (value == null || String(value).trim() === '') return '—';
  const step = canonicalStep(value);
  return STAGE_LABELS[step] || fallback(value);
};
export const pieceStatusLabel = value => PIECE_STATUS[key(value)] || fallback(value);
export const reworkStatusLabel = value => REWORK_STATUS[key(value)] || fallback(value);
export const pieceReplacementStatusLabel = value => PIECE_REPLACEMENT_STATUS[key(value)] || fallback(value);
export const replacementOrderStatusLabel = value => REPLACEMENT_STATUS_LABELS[value]?.label || REPLACEMENT_STATUS_LABELS[key(value)]?.label || fallback(value);
export const readingResultLabel = value => RESULT_STATUS[key(value)] || fallback(value);
export const readerTypeLabel = value => READER_TYPE[key(value)] || fallback(value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = value => UUID.test(String(value || ''));

// Leituras antigas guardam o operador como texto; as novas, como id + snapshot do nome.
export const readingOperatorName = reading => reading?.operator_name_snapshot
  || (reading?.operator && !isUuid(reading.operator) ? reading.operator : '') || 'Operador não informado';
export const readingPlace = reading => [reading?.cell_name, reading?.station_name, reading?.machine_name]
  .filter(Boolean).filter((value, index, list) => list.indexOf(value) === index).join(' · ');

export function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '';
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'menos de 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  const days = Math.floor(hours / 24);
  return `${days} d${hours % 24 ? ` ${hours % 24} h` : ''}`;
}

export const formatDateTime = value => {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime())
    ? date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às')
    : '—';
};
