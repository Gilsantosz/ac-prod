import { plainCellName } from './productionReports/cellNames.js';
export class TelegramError extends Error {
  constructor(code, { uncertain = false, retryAfter = null } = {}) {
    super(code); this.code = code; this.uncertain = uncertain; this.retryAfter = retryAfter;
  }
}
export async function telegramCall(token, method, payload, { transport = globalThis.fetch, timeoutMs = 12000, sending = false } = {}) {
  if (!token) throw new TelegramError('TELEGRAM_TOKEN_NOT_CONFIGURED');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await transport(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', ...(payload instanceof FormData ? {body:payload} : {headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}), signal: controller.signal });
    } catch { throw new TelegramError('TELEGRAM_RESPONSE_UNKNOWN', { uncertain: sending }); }
    let data;
    try { data = await response.json(); }
    catch { throw new TelegramError('TELEGRAM_INVALID_RESPONSE', { uncertain: sending }); }
    if (!response.ok || data.ok !== true) {
      const status = data.error_code || response.status;
      if (status === 429) throw new TelegramError('TELEGRAM_RATE_LIMIT', { retryAfter: Math.max(1, Math.min(86400, Number(data.parameters?.retry_after) || 60)) });
      if (status >= 500) throw new TelegramError('TELEGRAM_RESPONSE_UNKNOWN', { uncertain: sending });
      throw new TelegramError(({ 401: 'TELEGRAM_TOKEN_INVALID', 403: 'TELEGRAM_PERMISSION_DENIED', 400: 'TELEGRAM_DESTINATION_INVALID' })[status] || 'TELEGRAM_REJECTED');
    }
    if (!data.result) throw new TelegramError('TELEGRAM_INVALID_RESPONSE', { uncertain: sending });
    return data.result;
  } finally { clearTimeout(timer); }
}
// O WhatsApp mostra *negrito*; o Telegram mostrava os asteriscos. Em vez de parse_mode (que
// rejeita a mensagem inteira se um nome tiver caractere reservado), o negrito vai como
// entidade: o texto segue literal e sem asteriscos. O Telegram aceita até 100 entidades.
export function telegramTextEntities(source) {
  const value = String(source ?? ''), entities = [];
  let text = '', last = 0;
  for (const match of value.matchAll(/\*(\S(?:[^*\n]*\S)?)\*/g)) {
    text += value.slice(last, match.index);
    if (entities.length < 100) entities.push({ type: 'bold', offset: text.length, length: match[1].length });
    text += match[1];
    last = match.index + match[0].length;
  }
  return { text: text + value.slice(last), entities };
}
// Botões de link permitidos. A mensagem guarda só o nome; o endereço nunca vem do banco.
const messageButtons = { lots: { text: 'Abrir lotes no LeoFlow', url: 'https://leoflow.net/consulta-pedidos' } };
export async function sendTelegramPart(token, destination, source, options = {}) {
  if (!source || source.length > 4096) throw new TelegramError('TELEGRAM_MESSAGE_TOO_LONG');
  const { text, entities } = telegramTextEntities(plainCellName(source));
  const result = await telegramCall(token, 'sendMessage', { chat_id: destination.chat_id, ...(destination.thread_id ? { message_thread_id: destination.thread_id } : {}), text, ...(entities.length ? { entities } : {}), ...(Object.hasOwn(messageButtons, options.button || '') ? { reply_markup: { inline_keyboard: [[messageButtons[options.button]]] } } : {}), link_preview_options: { is_disabled: true }, allow_paid_broadcast: false }, { ...options, sending: true });
  if (!Number.isInteger(result.message_id) || String(result.chat?.id) !== String(destination.chat_id)) throw new TelegramError('TELEGRAM_INVALID_RESPONSE', { uncertain: true });
  return { messageId: String(result.message_id), chatId: String(result.chat.id), acceptedAt: new Date().toISOString() };
}
export async function sendTelegramPhoto(token, destination, bytes, caption = '', options = {}) {
  if (!bytes?.byteLength || bytes.byteLength>500000 || typeof caption!=='string' || caption.length>1024) throw new TelegramError('REPORT_CHART_INVALID');
  const payload=new FormData();
  payload.set('chat_id',String(destination.chat_id));
  if (destination.thread_id) payload.set('message_thread_id',String(destination.thread_id));
  if (caption) payload.set('caption',plainCellName(caption));
  payload.set('allow_paid_broadcast','false');
  payload.set('photo',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'leoflow-producao-metas.png');
  const result=await telegramCall(token,'sendPhoto',payload,{...options,sending:true});
  if (!Number.isInteger(result.message_id) || String(result.chat?.id)!==String(destination.chat_id)) throw new TelegramError('TELEGRAM_INVALID_RESPONSE',{uncertain:true});
  return {messageId:String(result.message_id),chatId:String(result.chat.id),acceptedAt:new Date().toISOString()};
}
export async function verifyTelegramDestination(token, destination, options = {}) {
  const bot = await telegramCall(token, 'getMe', {}, options);
  const chat = await telegramCall(token, 'getChat', { chat_id: destination.chat_id }, options);
  if (chat.type === 'private' && destination.profile_id && destination.link_verified_at) return { botId: String(bot.id), botUsername: String(bot.username || ''), chatId: String(chat.id), title: destination.name, chatType: chat.type };
  if (!['group', 'supergroup', 'channel'].includes(chat.type)) throw new TelegramError('TELEGRAM_GROUP_REQUIRED');
  const member = await telegramCall(token, 'getChatMember', { chat_id: chat.id, user_id: bot.id }, options);
  if (['left', 'kicked'].includes(member.status) || member.status === 'restricted' && !member.can_send_messages || chat.type === 'channel' && !member.can_post_messages && member.status !== 'creator') throw new TelegramError('TELEGRAM_PERMISSION_DENIED');
  return { botId: String(bot.id), botUsername: String(bot.username || ''), chatId: String(chat.id), title: String(chat.title || destination.name), chatType: chat.type };
}
const number = value => value == null ? 'sem base' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const label = value => String(value ?? '').replace(/[\r\n\t]/g, ' ').replace(/https?:\/\/\S+/gi, '').slice(0, 120);
function cellIcon(cell) {
  const name=String(cell || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  return name.includes('corte') || name.includes('serra') ? '✂️' : name.includes('marcen') ? '🌲' : name.includes('embal') ? '📦'
    : name.includes('bordo') || name.includes('borda') ? '📏' : name.includes('capas') ? '🪵' : name.includes('exped') ? '🚚'
    : name.includes('furac') ? '🛠️' : name.includes('separ') ? '🔀' : name.includes('usin') || name.includes('cnc') ? '⚙️' : '🏭';
}
function comparisonLines(row) {
  const unit = label(row.unitLabel), measured=Boolean(row.entries) && !row.measurementPending;
  const produced=measured ? `${number(row.realized)} ${unit}` : row.measurementPending ? 'medição física pendente' : 'sem apontamentos';
  const lines = [`🎯 Meta vigente: ${row.target==null?'— (sem base)':`${number(row.target)} ${unit}`}`, `🏭 Produzido: ${produced}`];
  if (measured && row.efficiencyTarget != null) {
    lines.push(`${row.efficiencyTarget >= 100 ? '✅' : '🟡'} Atingimento: ${number(row.efficiencyTarget)}%`);
    if (row.differenceTarget != null) lines.push(`${row.differenceTarget >= 0 ? '📈' : '📉'} Diferença da meta: ${row.differenceTarget > 0 ? '+' : ''}${number(row.differenceTarget)} ${unit}`);
  } else {
    lines.push('📈 Atingimento: —');
    lines.push(`⚠️ ${!row.entries ? 'Sem apontamentos; atingimento indisponível.' : row.measurementPending ? 'Medição física pendente; peças não substituem metros ou chapas.' : 'Sem meta comparável completa; atingimento indisponível.'}`);
  }
  if (row.downtime != null) lines.push(`⏸️ Paradas: ${number(row.downtime)} min`);
  return lines;
}
export function renderTelegramReport(snapshot) {
  if (snapshot.coverage?.complete !== true) throw new TelegramError('REPORT_QUERY_INCOMPLETE');
  if (snapshot.manualMessageText) {
    const footer=snapshot.deliveryPresentation?.textFooter===false?'':`\n\nRevisão ${snapshot.revision} · https://leoflow.net/resumo-diario?date=${snapshot.productiveDate}&sector=${snapshot.sector.id}&report=${snapshot.reportId || ''}`;
    const lines=(snapshot.manualMessageText+footer).split('\n');
    const parts=[];let text='';
    for (const line of lines) {
      if (line.length>3700) throw new TelegramError('TELEGRAM_MESSAGE_TOO_LONG');
      if (text.length+line.length+1>3900){parts.push(text);text='';}
      text+=(text?'\n':'')+line;
    }
    if (text) parts.push(text);
    return parts.map((text,index)=>({index,text,...(snapshot.messageButton && index===parts.length-1?{button:snapshot.messageButton}:{}),state:'pending',attempts:0}));
  }
  const params = new URLSearchParams({ date: snapshot.productiveDate, sector: snapshot.sector.id, report: snapshot.reportId || '' });
  for (const shift of snapshot.filters.shifts) params.append('shift', shift);
  for (const cell of snapshot.filters.cells) params.append('cell', cell);
  const lines = ['📊 Leo Flow · Leo Madeiras', '📋 RESUMO DIÁRIO', `🏢 Setor: ${label(snapshot.sector.name)}`, `📅 ${snapshot.period.mode === 'last_productive_day' ? 'Último dia produtivo' : 'Data produtiva'}: ${snapshot.productiveDate.split('-').reverse().join('/')}`, `🕒 Turnos: ${snapshot.filters.shifts.map(shift=>`${({'1º Turno':'🟨','2º Turno':'🟦','3º Turno':'🟪'})[shift] || '🕒'} ${label(shift)}`).join(' · ')}`, '', '🏭 RESUMO POR CÉLULA', ''];
  for (const row of snapshot.summary.byCell) lines.push(`${cellIcon(row.cell)} ${label(row.cell)} · ${label(row.unitLabel)}`, ...comparisonLines(row), '');
  lines.push('🧮 TOTAIS POR UNIDADE', '');
  for (const row of snapshot.summary.totalsByUnit) lines.push(`📦 ${label(row.unitLabel)}`, ...(row.totalStage ? [`🏁 Última etapa: ${label(row.totalStage)}`] : []), ...comparisonLines(row), '');
  if (!snapshot.coverage.eligibleRows) lines.push('⚠️ Nenhum apontamento válido neste período.');
  lines.push(...snapshot.observations.map(value => `⚠️ ${value}`), '', `🗓️ Gerado: ${new Date(snapshot.generatedAt).toLocaleString('pt-BR', { timeZone: snapshot.timezone })} | Revisão ${snapshot.revision}`, `Abrir no LeoFlow (login necessário): https://leoflow.net/resumo-diario?${params}`);
  const parts = []; let current = '';
  for (const line of lines) {
    // Cell labels are bounded. The authenticated link may grow with many filters.
    const chunks = line.length > 3700 ? [line.startsWith('Abrir no') ? `Abrir no LeoFlow (login necessário): https://leoflow.net/resumo-diario?date=${snapshot.productiveDate}&sector=${snapshot.sector.id}&report=${snapshot.reportId || ''}` : line.slice(0, 3700)] : [line];
    for (const chunk of chunks) { if ((current + '\n' + chunk).length > 3900) { parts.push(current); current = ''; } current += (current ? '\n' : '') + chunk; }
  }
  if (current) parts.push(current);
  return parts.map((text, i) => ({ index: i, text: parts.length > 1 ? `Parte ${i + 1}/${parts.length}\n${text}` : text, state: 'pending', attempts: 0 }));
}
export function reportDeliveryParts(snapshot) {
  const parts=snapshot.test ? [{index:0,text:snapshot.testText,state:'pending',attempts:0}] : renderTelegramReport(snapshot);
  for (const [chartIndex,chart] of (snapshot.charts || []).entries()) {
    parts.push({index:parts.length,kind:'photo',chartIndex,...(snapshot.deliveryPresentation?.photoCaption===false?{}:{caption:chart.caption}),state:'pending',attempts:0});
  }
  return parts;
}
