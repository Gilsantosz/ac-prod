import { normalizedName, REPORT_SHIFTS, validateDailyReport } from './manualDailyReport';
import { manualImportPeopleIssue } from './manualProductionImportPeople';

export const MANUAL_IMPORT_MAX_TEXT = 24000;
function clean(value) {
  const text = String(value || '').replace(/&#x20;|&nbsp;/gi, ' ').replace(/[\*_`\\]/g, '');
  return text.replace(/^[^\p{L}\p{N}]+/u, prefix => {
    const rest = text.slice(prefix.length);
    // Preserve a signed quantity, but strip a list bullet before "1º Turno".
    const signedAmount = /[-−–—]\s*$/.test(prefix) && /^\d/.test(rest);
    const shiftHeading = /^[123]\s*[º°oª]?\s*(?:turno|t\b)/i.test(rest);
    return signedAmount && !shiftHeading ? '-' : '';
  }).trim();
}
const comparable = value => normalizedName(clean(value)).replace(/[^a-z0-9]+/g, ' ').trim();
const amountPattern = /^(.*?)\s*[:=|—–-]?\s*(\d[\d.,\s]*?)\s*(p[çc]s?|pe[çc]as?|metros?|m(?:ts?)?|chapas?|un(?:id(?:ade)?s?|ds?)?|capas?|vol(?:umes?|s)?)?\.?\s*$/i;
const countUnits = new Set(['pieces', 'sheets', 'covers', 'volumes', 'units']);
// "un" é uma contagem genérica e assume a unidade do item reconhecido, nunca metros. Cada capa
// fechada é um volume: o texto pode dizer capas ou volumes, com o mesmo número.
const unitFits = (unit, row) => !unit || unit === row.unit || (unit === 'units' && countUnits.has(row.unit))
  || (row.key === 'emb_capas' && ['covers', 'volumes'].includes(unit));
const shiftPattern = /\b([123])\s*[º°oª]?\s*(?:turno|t\b)/i;
const shiftFor = line => { const match = shiftPattern.exec(line); return match ? REPORT_SHIFTS[Number(match[1]) - 1] : null; };
const unitFor = value => {
  const unit = normalizedName(value);
  if (/^(pcs?|pecas?)$/.test(unit)) return 'pieces';
  if (/^(m|mts?|metros?)$/.test(unit)) return 'meters';
  if (/^chapas?$/.test(unit)) return 'sheets';
  if (/^capas?$/.test(unit)) return 'covers';
  if (/^vol(umes?|s)?$/.test(unit)) return 'volumes';
  return unit ? 'units' : null;
};
export function importedQuantity(value) {
  const original = String(value).trim();
  if (/\d\s+\d/.test(original) && !/^\d{1,3}(?:\s+\d{3})+(?:,\d+)?$/.test(original)) return NaN;
  const compact = original.replace(/\s/g, '');
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(compact)) return Number(compact.replace(/\./g, '').replace(',', '.'));
  if (/^\d+(?:[.,]\d+)?$/.test(compact)) return Number(compact.replace(',', '.'));
  return NaN;
}
const rowInSection = (row, section) => !section || row.section === section || (section === 'Linha Evidência' && row.key === 'ev_chapas');
function rowCandidates(label, section, rows) {
  const name = comparable(label);
  const aliases = { emb: ['embalagem', 'pecas embaladas', 'total de pecas embaladas'], emb_leomob: ['leo mob', 'leo mob embalado'], emb_capas: ['capas fechadas'], sl: ['Biesse 4', 'Biesse 4 Leroy'], atr_sec: ['Seccionadora Matic'], atr_col: ['SCM'], atr_fur: ['BHX'], ev_chapas: section === 'Linha Evidência' ? ['Qtd. Chapas', 'Qtd de chapas', 'Quantidade de chapas', 'Chapas'] : [] };
  const direct = rows.filter(row => [row.label, `${row.section} ${row.label}`, ...(aliases[row.key] || [])].some(alias => comparable(alias).replace(/\s/g, '') === name.replace(/\s/g, '')));
  return direct.filter(row => rowInSection(row, section));
}

const selectedAbsences = analysis => (analysis.absences || []).filter(item => item.selected !== false);
const unlinkedSourceMatch = (old, incoming) => !old.employee_id && !old.operator_id && incoming.matchFrom === 'unique' && incoming.sourceName && old.shift === incoming.shift && comparable(old.name) === comparable(incoming.sourceName);
const samePerson = (a, b) => Boolean((a.employee_id && a.employee_id === b.employee_id) || (a.operator_id && a.operator_id === b.operator_id) || comparable(a.name) === comparable(b.name) || unlinkedSourceMatch(a, b) || unlinkedSourceMatch(b, a));
const metadataFields = ['atrLots', 'evidencePattern', 'notes'];
function calendarDate(value) {
  const match = /^(?:(\d{2})\/(\d{2})\/(\d{4})|(\d{4})-(\d{2})-(\d{2}))$/.exec(value);
  if (!match) return '';
  const date = match[4] ? `${match[4]}-${match[5]}-${match[6]}` : `${match[3]}-${match[2]}-${match[1]}`;
  const parsed = new Date(date + 'T12:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : '';
}

// Resumo do bloco ("1 falta · 1 atraso · 2 por banco de horas"): contagem, nunca uma pessoa.
const ABSENCE_SUMMARY = /^\d+\s+(?:faltas?|afastamentos?|ocorrencias?|atrasos?|saidas? antecipadas?|por banco de horas|ausencias? cadastradas?)\b/;

function parseAbsence(line, shift, shiftExplicit, index, result) {
  if (ABSENCE_SUMMARY.test(comparable(line))) return;
  const match = /^(.+?)\s*:\s*1\s+(falta parcial|falta|afastamento)\s*[—–-]\s*(.+)$/i.exec(line);
  if (!match) { result.errors.push(`Confira o Absenteísmo: ${line.slice(0, 200)}`); return; }
  const parts = match[3].split(/\s+·\s+/), name = parts.shift().trim();
  const explicit = parts.find(part => shiftFor(part));
  const type = ({ falta: 'falta', 'falta parcial': 'parcial', afastamento: 'afastamento' })[normalizedName(match[2])];
  const hours = /\(([\d.,]+)\s*h\)/i.exec(parts.join(' '))?.[1];
  const returnPart = parts.find(part => /^retorno\s*:/i.test(part));
  const startPart = parts.find(part => /^in[ií]cio\s*:/i.test(part));
  const ended_on = returnPart ? calendarDate(returnPart.replace(/^retorno\s*:\s*/i, '')) : null;
  const started_on = startPart ? calendarDate(startPart.replace(/^in[ií]cio\s*:\s*/i, '')) : '';
  if ((returnPart && !ended_on) || (startPart && !started_on)) result.errors.push(`Confira as datas da ausência de ${name}.`);
  const reason = parts.filter(part => !shiftFor(part) && !/^(?:retorno\s*:|in[ií]cio\s*:|em andamento)/i.test(part)).join(' · ');
  result.absences.push({ id: `absence-${index}`, name, cell_name: match[1].trim(), type, shift: explicit ? shiftFor(explicit) : shift,
    shiftExplicit: Boolean(explicit || shiftExplicit), reason: reason || 'Ocorrência informada no relatório de produção; motivo não informado.',
    hours: hours ? String(importedQuantity(hours)) : '', started_on, ended_on, selected: true, source: line.slice(0, 200) });
  if (type === 'parcial' && !hours) result.warnings.push(`Informe as horas de falta parcial de ${name} na prévia.`);
}

function absenceGroupHeader(line) {
  const match = /^(.+?)\s*:\s*(\d+)\s+(faltas?\s+parcia(?:l|is)|faltas?|afastamentos?)\s*(?:[—–-]\s*(.*))?$/i.exec(line);
  if (!match) return null;
  const type = normalizedName(match[3]);
  return { cell: match[1].trim(), count: Number(match[2]), type: /parci/.test(type) ? 'falta parcial' : /^afast/.test(type) ? 'afastamento' : 'falta', tail: match[4] || '' };
}

function addAbsenceGroupNames(group, text, result, shared = false) {
  const [names, ...details] = text.split(/\s+·\s+/);
  if (shared) group.details = details;
  // Preserve compound surnames such as "Costa e Silva". Conjunctions are
  // considered only after every explicit separator and following name line.
  for (const raw of names.split(/[\/;,|]+/)) {
    const name = raw.replace(/^\s*\d{1,3}\s*[.)]\s*/, '').trim();
    if (!name) continue;
    if (!/^\p{L}/u.test(name) || name.includes(':')) { result.errors.push(`Confira o nome no Absenteísmo de ${group.cell}: ${name.slice(0, 120)}`); continue; }
    group.people.push({ name, details: shared ? [] : details });
  }
}

/** Recognize explicit quantities only. Ambiguous labels and day totals require review. */
export function parseManualProductionSource(value, { rows, shift = REPORT_SHIFTS[0], sectorName = '' }) {
  const text = String(value || '');
  if (!text.trim()) throw new Error('Cole uma mensagem ou leia uma imagem com a produção.');
  if (text.length > MANUAL_IMPORT_MAX_TEXT) throw new Error('Use um texto de até 24.000 caracteres.');
  const result = { date: '', entries: [], absences: [], supervisors: {}, warnings: [], errors: [] };
  const totals = [], sections = [...new Set(rows.map(row => row.section))];
  let currentRow = null, currentLabel = '', currentShift = shift, explicitShift = false, section = '', absences = false;
  let itemBlock = false, sectionStart = 0, leroy = false;
  let absenceBlock = null, absenceGroup = null, goalsBlock = false, absencePerson = null;
  const finishAbsenceGroup = () => {
    if (!absenceGroup) return;
    const group = absenceGroup;
    absenceGroup = null;
    if (group.count > 1 && group.people.length < group.count) {
      const expanded = group.people.flatMap(person => person.name.split(/\s+(?:e|&)\s+/i).map(name => ({ ...person, name: name.trim() })));
      if (expanded.length === group.count) group.people = expanded;
    }
    if (group.count > 200 || group.people.length !== group.count) result.errors.push(`Confira o Absenteísmo de ${group.cell}: foram informadas ${group.count} ocorrência(s), mas lidos ${group.people.length} nome(s).`);
    for (const [personIndex, person] of group.people.entries()) {
      const details = [...person.details, ...group.details];
      parseAbsence(`${group.cell}: 1 ${group.type} — ${person.name}${details.length ? ' · ' + details.join(' · ') : ''}`, group.shift, group.shiftExplicit, `${group.index}-${personIndex}`, result);
    }
  };
  // Formato novo do Leo Flow: o nome num tópico e, nas linhas seguintes, "Célula · Turno",
  // o tipo com a justificativa (ou "Motivo:") e, no afastamento, "Retorno:".
  const finishAbsencePerson = () => {
    if (!absencePerson) return;
    const person = absencePerson;
    absencePerson = null;
    if (!person.cell) { result.errors.push(`Confira o Absenteísmo: ${person.name.slice(0, 200)}`); return; }
    const parts = [person.name, person.shift + (person.hours ? ` (${person.hours} h)` : ''), person.reason, person.returns].filter(Boolean);
    parseAbsence(`${person.cell}: 1 ${person.type} — ${parts.join(' · ')}`, currentShift, explicitShift && declaredShifts.size === 1, person.index, result);
  };
  const absencePersonLine = (line, index) => {
    if (!absencePerson) {
      if (line.includes(':') || !/^\p{L}[\p{L}\p{M}.' -]*$/u.test(line)) return false;
      absencePerson = { name: line, index, type: absenceBlock.leaves ? 'afastamento' : 'falta', cell: '', shift: '', hours: '', reason: '', returns: '' };
      return true;
    }
    const place = /^(.+?)\s+·\s+(.+)$/.exec(line);
    if (!absencePerson.cell && place && shiftFor(place[2])) { absencePerson.cell = place[1].trim(); absencePerson.shift = place[2].trim(); return true; }
    const returns = /^retorno\s*:\s*(.+)$/i.exec(line);
    if (returns) { absencePerson.returns = /^\d/.test(returns[1]) ? `Retorno: ${returns[1].trim()}` : ''; return true; }
    const reason = /^motivo\s*:\s*(.*)$/i.exec(line);
    if (reason) { absencePerson.reason = reason[1].trim(); return true; }
    // Do cadastro de ausências: "Atraso: chegou às 15:30 (1h15)". O tipo e o horário viram a justificativa.
    const timed = /^(atraso|sa[ií]da antecipada|falta parcial|banco de horas)\s*(?::\s*(.+?))?\s*\((?:(\d+)h(\d{2})?|(\d+)\s*min)\)$/i.exec(line);
    if (timed && absencePerson.cell) {
      const hours = (Number(timed[3] || 0) * 60 + Number(timed[4] || timed[5] || 0)) / 60;
      const whole = /^turno inteiro$/i.test(timed[2] || '');
      absencePerson.type = whole ? 'falta' : 'falta parcial';
      if (!whole) absencePerson.hours = String(Math.round(((Number(absencePerson.hours.replace(',', '.')) || 0) + hours) * 100) / 100).replace('.', ',');
      absencePerson.reason = [absencePerson.reason, [timed[1], timed[2]].filter(Boolean).join(': ')].filter(Boolean).join('; ');
      return true;
    }
    const kind = /^(falta parcial|falta|afastamento|aus[eê]ncia cadastrada)\b\s*(?:\(([\d.,]+)\s*h\))?\s*(?:·\s*(.*))?$/i.exec(line);
    if (kind && absencePerson.cell) {
      const type = normalizedName(kind[1]);
      absencePerson.type = type === 'falta parcial' ? 'falta parcial' : type === 'afastamento' ? 'afastamento' : 'falta';
      absencePerson.hours = kind[2] || '';
      absencePerson.reason = (kind[3] || '').replace(/\s*·\s*Registro de aus[eê]ncia$/i, '').trim();
      return true;
    }
    return false;
  };
  const finishAbsences = () => {
    finishAbsencePerson();
    finishAbsenceGroup();
    if (!absenceBlock) return;
    const count = result.absences.length - absenceBlock.start;
    if (absenceBlock.empty && (count > 0 || absenceBlock.total > 0)) result.errors.push('O Absenteísmo informa nenhuma falta, mas também contém ocorrências. Confira a mensagem.');
    if (absenceBlock.total != null && absenceBlock.total !== count) result.errors.push(`O total do Absenteísmo (${absenceBlock.total}) difere das pessoas lidas (${count}). Confira a mensagem.`);
    absenceBlock = null;
  };
  const declaredShifts = new Set();
  // WhatsApp reports often put date, shift and supervisor on the same line.
  // Split metadata labels before validating a complete calendar date.
  const lines = text.replace(/\r/g, '')
    .replace(/[|¦][\t ]*(?=[^\p{L}\p{N}\n]*(?:Data|Turno|Supervisor|Setor)\s*:)/giu, '\n')
    .replace(/(?:📅|🔄|🔃|👤)[\t ]*(?=(?:Data|Turno|Supervisor|Setor)\s*:)/giu, '\n')
    .replace(/([^\n])\s*(?=Supervisor\s*:)/gi, '$1\n')
    .split('\n').map(clean).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    const source = line.slice(0, 200), name = comparable(line);
    const dateMatch = /^data\s*:\s*(?:(\d{2})\/(\d{2})\/(\d{4})|(\d{4})-(\d{2})-(\d{2}))\s*$/i.exec(line);
    if (/^data\s*:/i.test(line)) {
      finishAbsenceGroup();
      if (!dateMatch) { result.errors.push('A data encontrada é inválida. Use dd/mm/aaaa.'); continue; }
      const date = dateMatch[4] ? `${dateMatch[4]}-${dateMatch[5]}-${dateMatch[6]}` : `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
      const parsedDate = new Date(date + 'T12:00:00Z');
      if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) result.errors.push('A data encontrada é inválida. Corrija o texto.');
      if (result.date && result.date !== date) result.errors.push('A mensagem contém mais de uma data. Importe um dia por vez.');
      result.date = date; continue;
    }
    if (/^setor\s*:/i.test(line)) {
      finishAbsenceGroup();
      if (sectorName && comparable(line.split(':').slice(1).join(':')) !== comparable(sectorName)) result.errors.push('O setor da mensagem difere do setor aberto. Confira o setor ou corrija o texto.');
      continue;
    }
    if (/^(?:turno\s*:|[123]\s*[º°oª]?\s*turno\s*$)/i.test(line)) {
      finishAbsenceGroup();
      const parsed = shiftFor(line.replace(/^turno\s*:\s*/i, '') + (/^turno\s*:/i.test(line) ? ' Turno' : ''));
      if (parsed) { currentShift = parsed; explicitShift = true; declaredShifts.add(parsed); }
      else result.errors.push('O turno não foi identificado. Use 1º, 2º ou 3º Turno.');
      continue;
    }
    if (/^supervisor\s*:/i.test(line)) {
      finishAbsenceGroup();
      const supervisor = line.replace(/^supervisor\s*:\s*/i, '').trim();
      if (supervisor && !/^n[aã]o informado$/i.test(supervisor)) {
        if (supervisor.length > 120) result.errors.push('O nome do supervisor deve ter até 120 caracteres.');
        if (result.supervisors[currentShift] && result.supervisors[currentShift] !== supervisor) result.errors.push(`Há dois supervisores para ${currentShift}. Confira a mensagem.`);
        result.supervisors[currentShift] = supervisor;
      }
      continue;
    }
    const lots = /^(?:ATR\s*[·—–-]\s*)?Lotes em opera[çc][aã]o\s*:\s*(.+)$/i.exec(line);
    if (lots) { finishAbsenceGroup(); result.atrLots = lots[1].trim(); continue; }
    const evidence = /^(?:Linha Evid[eê]ncia\s*[·—–-]\s*)?Padr[aã]o\s*:\s*(.+)$/i.exec(line);
    if (evidence) { finishAbsenceGroup(); result.evidencePattern = evidence[1].trim(); continue; }
    if (/^observa[çc][oõ]es\s*:/i.test(line)) { finishAbsenceGroup(); result.notes = line.replace(/^observa[çc][oõ]es\s*:\s*/i, ''); continue; }
    if (/^(?:absenteismo|afastamentos)\b/.test(name) && !/^afastamentos?\s*:/i.test(line)) { finishAbsences(); goalsBlock = false; absenceBlock = { start: result.absences.length, total: null, empty: false, leaves: /^afastamentos/.test(name) }; absences = true; currentRow = null; currentLabel = ''; continue; }
    const nextLeroy = /^seccionadora leroy(?: producao.*)?$/.test(name);
    // A machine number in this heading identifies the line, never production.
    const nextEvidence = /^linha evidencia(?: biesse ?4)?(?: producao.*)?$/.test(name);
    const nextSection = nextEvidence ? 'Linha Evidência' : nextLeroy ? 'Seccionadora' : sections.find(item => name === comparable(item) || name.startsWith(comparable(item) + ' producao'));
    // No bloco de metas o tópico é o nome da célula ("Embalagem"), não uma nova seção de produção.
    if (goalsBlock && nextSection && !/ producao/.test(name)) continue;
    if (nextSection) { finishAbsences(); goalsBlock = false; section = nextSection; currentRow = null; currentLabel = ''; absences = false; itemBlock = false; sectionStart = result.entries.length; leroy = nextLeroy; continue; }
    if (absences) {
      // Legacy production messages explicitly emit this line when nobody is
      // absent. It is a zero statement, never a person or a request to clear
      // absences already stored for another shift or an ongoing leave.
      if (/^(?:nenhum(?:a|as|s)?\s+(?:faltas?|ausencias?|ocorrencias?)(?:\s+(?:registrad[ao]s?|informad[ao]s?))?|sem\s+(?:faltas?|ausencias?|ocorrencias?)(?:\s+de absenteismo)?|0\s+(?:faltas?|ausencias?|ocorrencias?))$/.test(name)) { finishAbsenceGroup(); absenceBlock.empty = true; continue; }
      const total = /^total\s*:\s*(\d+)\s*(?:faltas?|ocorr[eê]ncias?|afastamentos?)\s*$/i.exec(line);
      if (absencePerson && absencePersonLine(line, index)) continue;
      finishAbsencePerson();
      if (total) {
        finishAbsenceGroup();
        if (absenceBlock.total != null && absenceBlock.total !== Number(total[1])) result.errors.push('Há totais diferentes no mesmo bloco de Absenteísmo. Confira a mensagem.');
        absenceBlock.total = Number(total[1]);
      }
      else {
        const header = absenceGroupHeader(line);
        if (header) {
          finishAbsenceGroup();
          absenceGroup = { ...header, people: [], details: [], shift: currentShift, shiftExplicit: explicitShift && declaredShifts.size === 1, index };
          addAbsenceGroupNames(absenceGroup, header.tail, result, true);
        } else if (ABSENCE_SUMMARY.test(name)) {
          finishAbsenceGroup(); // Generated breakdown, never another person.
        } else if (absenceGroup) addAbsenceGroupNames(absenceGroup, line, result);
        else if (/^.+ · .+:\s*\d+\s+ocorr[eê]ncias?$/i.test(line)) continue; // agregado sem nomes: nada a importar
        else if (absencePersonLine(line, index)) continue;
        else parseAbsence(line, currentShift, explicitShift && declaredShifts.size === 1, index, result);
      }
      continue;
    }
    // Resumo por célula e setor: são totais, não lançamentos por máquina. Não vira produção.
    if (/^(?:producao por celula|total do setor)\b/.test(name)) {
      if (!result.errors.some(item => item.startsWith('Esta mensagem é um resumo'))) result.errors.push('Esta mensagem é um resumo por célula e setor. Para importar, use a mensagem detalhada por máquina.');
      goalsBlock = true; currentRow = null; currentLabel = ''; continue;
    }
    // Relatório só do lote: não traz lançamento nenhum.
    if (/^relatorio dos? lotes?\b/.test(name)) {
      if (!result.errors.some(item => item.startsWith('Este é o relatório do lote'))) result.errors.push('Este é o relatório do lote, com o andamento por etapa. Ele não traz produção para importar.');
      goalsBlock = true; currentRow = null; currentLabel = ''; continue;
    }
    // Metas e andamento de lote são leitura do sistema, não lançamento: o bloco é pulado.
    if (/^(?:metas|lotes em operacao|lotes programados|lotes com producao|andamento dos? lotes?)\b/.test(name)) { goalsBlock = true; currentRow = null; currentLabel = ''; continue; }
    if (/^relatorio de producao/.test(name)) continue;
    // Metas nunca são importadas: "1º Turno: 40% de 1.400 peças" não é produção.
    if (goalsBlock) continue;

    const headingCandidates = rowCandidates(line, section, rows);
    if (headingCandidates.length === 1) { currentRow = headingCandidates[0]; currentLabel = currentRow.label; itemBlock = true; continue; }
    const quantity = amountPattern.exec(line);
    if (/^(?:[-−–—])\s*\d|[:=|]\s*[-−–—]\s*\d/.test(line)) { result.errors.push(`Quantidade negativa: ${source}`); continue; }
    let label = quantity ? clean(quantity[1]).replace(/[:=|—–-]+$/, '').trim() : line;
    const parsedShift = shiftFor(label);
    const isTotal = /^total(?: do dia)?\s*:?$/i.test(label);
    if (quantity && isTotal && section && !itemBlock) {
      const entries = result.entries.slice(sectionStart).filter(entry => {
        const row = rows.find(row => row.key === entry.rowKey);
        return row && rowInSection(row, section) && (section !== 'Seccionadora' || row.kind === 'production')
          && (!leroy || row.key === 'sl');
      });
      const amount = importedQuantity(quantity[2]), unit = unitFor(quantity[3]);
      const sum = entries.reduce((sum, entry) => sum + Number(entry.value), 0);
      const incompatible = unit && entries.some(entry => {
        const row = rows.find(row => row.key === entry.rowKey);
        return !row || !unitFits(unit, row);
      });
      if (!entries.length || !Number.isFinite(amount) || incompatible || Math.abs(sum - amount) > .001) result.errors.push(`O total de ${section}${leroy ? ' — Leroy' : ''} (${amount}) difere dos itens lidos (${sum}). Confira o texto.`);
      continue;
    }
    if (parsedShift && currentLabel) label = currentLabel;
    if (isTotal && currentLabel) label = currentLabel;
    let candidates = rowCandidates(label, section, rows);
    // Indented "Sobra" belongs to the preceding saw, never to its production.
    if (/^sobra$/i.test(label) && section === 'Seccionadora' && currentRow) candidates = rows.filter(row => row.key === currentRow.key.replace(/_sob$/, '') + '_sob');
    if (!quantity) {
      if (candidates.length === 1) { currentRow = candidates[0]; currentLabel = candidates[0].label; }
      else { currentRow = null; currentLabel = line; }
      continue;
    }
    if (/^total/i.test(quantity[1]) && !currentLabel) { result.warnings.push(`Total sem item identificado, não importado: ${source}`); continue; }
    const row = (isTotal || parsedShift || !label) && currentRow ? currentRow : candidates.length === 1 ? candidates[0] : null;
    const amount = importedQuantity(quantity[2]);
    if (!Number.isFinite(amount) || amount < 0 || amount > 999999999) { result.errors.push(`Quantidade inválida: ${source}`); continue; }
    if (isTotal && row && result.entries.some(entry => entry.rowKey === row.key)) { totals.push({ row, amount, source }); continue; }
    const unit = unitFor(quantity[3]);
    result.entries.push({ id: `line-${index}`, rowKey: row?.key || '', shift: isTotal ? '' : parsedShift || currentShift, shiftExplicit: !isTotal && Boolean(parsedShift || explicitShift), value: String(amount), unit, source, selected: true });
    if (!row) result.warnings.push(`Escolha o item para a linha: ${source}`);
    if (isTotal) result.warnings.push('Um total diário não identifica o turno. Escolha o turno correspondente ou desmarque a linha.');
    if (row) { currentRow = row; currentLabel = row.label; }
    if (!parsedShift && !isTotal && label) itemBlock = false;
  }
  for (const total of totals) {
    const sum = result.entries.filter(entry => entry.rowKey === total.row.key).reduce((sum, entry) => sum + Number(entry.value), 0);
    if (Math.abs(sum - total.amount) > .001) result.errors.push(`O total de ${total.row.label} (${total.amount}) difere dos turnos lidos (${sum}). Corrija o texto antes de analisar novamente.`);
  }
  finishAbsences();
  if (result.entries.length > 100) result.errors.push('Importe até 100 quantidades por vez.');
  if (!result.entries.length && !result.absences.length && !metadataFields.some(field => result[field])) result.warnings.push('Nenhuma quantidade foi identificada. Use, por exemplo: Peças embaladas: 150 peças.');
  result.warnings = [...new Set(result.warnings)];
  return result;
}

/** A photo may register automatically only when the source identifies the day,
 * shift and every quantity. Missing/ambiguous data stays editable in the preview. */
export function automaticManualImportIssue(analysis, report) {
  if (!analysis.date) return 'Informe a data da produção para registrar a imagem.';
  if (analysis.entries.some(entry => entry.selected && !entry.shiftExplicit)) return 'Confira o turno das quantidades antes de registrar.';
  if (selectedAbsences(analysis).some(entry => !entry.shiftExplicit)) return 'Confira o turno das ausências antes de registrar.';
  try { applyManualProductionImport({ ...report, date: analysis.date }, analysis); }
  catch (error) { return error.message; }
  return '';
}

/** Automatic registration fills gaps; a re-sent consolidated shift is never
 * added again or used to replace an existing value (including an explicit 0). */
export function missingManualProductionImport(report, analysis, recorded = report) {
  applyManualProductionImport(report, analysis); // Validate every selected source row first.
  let skipped = 0;
  const entries = analysis.entries.map(entry => {
    if (!entry.selected) return entry;
    const row = recorded.rows.find(row => row.key === entry.rowKey);
    const value = row?.values?.[entry.shift];
    if (value !== '' && value != null) { skipped += 1; return { ...entry, selected: false }; }
    if (row?.total !== '' && row?.total != null && !Object.values(row.values || {}).some(value => value !== '' && value != null)) throw new Error(`Confira os turnos de ${row.label}: já existe um total diário sem distribuição.`);
    const local = report.rows.find(row => row.key === entry.rowKey)?.values?.[entry.shift];
    if (local !== '' && local != null && Number(local) !== Number(entry.value)) throw new Error('Há uma quantidade diferente em edição neste item e turno. Salve ou corrija o rascunho antes de importar.');
    return entry;
  });
  const selected = entries.filter(entry => entry.selected);
  const recordedShifts = new Set(REPORT_SHIFTS.filter(shift => recorded.rows.some(row => row.values?.[shift] !== '' && row.values?.[shift] != null) || (recorded.absences || []).some(item => item.shift === shift)));
  const supervisors = Object.fromEntries(Object.entries(analysis.supervisors).filter(([shift]) => !recordedShifts.has(shift)));
  const absences = selectedAbsences(analysis).filter(item => {
    if ((recorded.absences || []).some(existing => samePerson(existing, item))) { skipped += 1; return false; }
    return true;
  });
  const filtered = { ...analysis, entries, supervisors, absences };
  let metadata = 0;
  for (const field of metadataFields) {
    if (!analysis[field]) continue;
    if (recorded[field]) { delete filtered[field]; skipped += 1; }
    else if (report[field] && report[field] !== analysis[field]) throw new Error('Há informações diferentes em edição. Salve ou confira o rascunho antes de importar.');
    else metadata += 1;
  }
  const registered = selected.length + absences.length + metadata;
  return { report: registered ? applyManualProductionImport(report, filtered) : report, registered, skipped };
}

/** Replace reviewed field values, preserving other shifts and existing absence records. */
export function applyManualProductionImport(report, analysis) {
  if (analysis.errors.length) throw new Error(analysis.errors[0]);
  const peopleIssue = manualImportPeopleIssue(analysis);
  if (peopleIssue) throw new Error(peopleIssue);
  if (analysis.date && analysis.date !== report.date) throw new Error('Selecione no relatório a mesma data da imagem ou mensagem antes de importar.');
  const entries = analysis.entries.filter(entry => entry.selected);
  const absences = selectedAbsences(analysis);
  if (!entries.length && !absences.length && !metadataFields.some(field => analysis[field])) throw new Error('Selecione pelo menos uma quantidade ou ocorrência para preencher.');
  const seen = new Set();
  for (const entry of entries) {
    const row = report.rows.find(row => row.key === entry.rowKey);
    if (!row || !REPORT_SHIFTS.includes(entry.shift)) throw new Error(`Escolha o item e o turno de cada linha selecionada. Linha: ${entry.source || entry.rowKey || 'sem identificação'}`);
    if (!unitFits(entry.unit, row)) throw new Error(`A unidade da linha não corresponde a ${row.label}. Confira o texto e o item.`);
    const target = row.key + '/' + entry.shift;
    if (seen.has(target)) throw new Error(`Há mais de uma linha para ${row.label} · ${entry.shift}. Desmarque a duplicada ou consolide o texto.`);
    seen.add(target);
    if (entry.value === '' || !Number.isFinite(Number(entry.value))) throw new Error(`Informe a quantidade de ${row.label}.`);
  }
  const shifts = [...new Set([...entries.map(entry => entry.shift), ...absences.map(entry => entry.shift)])];
  const supervisors = Object.fromEntries(Object.entries(analysis.supervisors).filter(([shift]) => shifts.includes(shift)));
  const next = { ...report, shift: shifts.length === 1 ? shifts[0] : report.shift, supervisors: { ...report.supervisors, ...supervisors }, rows: report.rows.map(row => {
    const additions = entries.filter(entry => entry.rowKey === row.key);
    if (!additions.length) return row;
    const values = { ...row.values, ...Object.fromEntries(additions.map(entry => [entry.shift, entry.value])) };
    return { ...row, values, total: String(Object.values(values).reduce((sum, value) => sum + Number(value || 0), 0)) };
  }) };
  const additions = [];
  for (const item of absences) {
    if (String(item.reason || '').length > 2000) throw new Error(`A justificativa de ${item.name} deve ter até 2.000 caracteres.`);
    if (additions.some(existing => samePerson(existing, item))) throw new Error(`${item.name} aparece mais de uma vez no Absenteísmo. Confira a mensagem.`);
    if ((report.absences || []).some(existing => samePerson(existing, item))) continue;
    const { selected: _selected, source: _source, shiftExplicit: _explicit, id: _id, sourceName: _sourceName, personMatch: _personMatch, personCandidates: _candidates, registeredCell: _registeredCell, matchFrom: _matchFrom, ...absence } = item;
    if (absence.started_on && absence.started_on > report.date) throw new Error(`Confira o início da ausência de ${absence.name}.`);
    additions.push({ ...absence, id: crypto.randomUUID(), started_on: absence.started_on || report.date, ended_on: absence.ended_on || null });
  }
  // Keep an unfinished local absence editable when importing only quantities.
  validateDailyReport({ ...next, absences: additions });
  next.absences = [...(report.absences || []), ...additions];
  if (next.absences.length > 200) throw new Error('O relatório permite até 200 ausências por data.');
  for (const field of metadataFields) if (analysis[field]) {
    if (analysis[field].length > (field === 'notes' ? 10000 : 1000)) throw new Error('O texto complementar do relatório ultrapassa o limite.');
    next[field] = analysis[field];
  }
  return next;
}

