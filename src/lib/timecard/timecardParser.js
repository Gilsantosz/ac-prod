// Leitura do relatório "Cartão Ponto" (PDF gerado pelo sistema de ponto) a partir do texto posicionado de
// cada página. Não depende do pdfjs: recebe itens { str, x, y, w } em coordenadas PDF (y cresce para cima),
// o que permite testar com dados sintéticos. Os valores de horas são minutos inteiros (com sinal no saldo).

/** Colunas numéricas da grade diária, na ordem do relatório. */
export const TIMECARD_COLUMNS = Object.freeze([
  'worked', 'night', 'night_bonus', 'reduced', 'excused', 'absence_late', 'certificate_morning', 'certificate_afternoon',
  'overtime_50', 'overtime_60', 'overtime_80', 'overtime_100', 'bank_credit', 'bank_debit', 'comp_credit', 'comp_debit',
]);

// Centros das colunas no layout de referência (página de 596 pt). Usados quando o cabeçalho não é reconhecido.
const DEFAULT_PAGE_WIDTH = 596;
const DEFAULT_CENTERS = Object.freeze({
  worked: 167.5, night: 201.9, night_bonus: 232.1, reduced: 262.2, excused: 292.5, absence_late: 319,
  certificate_morning: 336, certificate_afternoon: 358, overtime_50: 388.5, overtime_60: 412.9, overtime_80: 436.4,
  overtime_100: 462.4, bank_credit: 486.1, bank_debit: 511.9, comp_credit: 538.5, comp_debit: 563,
});
// Ordem das palavras da 1ª linha do cabeçalho que nomeiam as colunas numéricas (Manhã/Tarde vêm da 2ª linha).
const HEADER_SEQUENCE = Object.freeze([
  ['horas', 'worked'], ['hora', 'night'], ['adic.', 'night_bonus'], ['hora', 'reduced'], ['hora', 'excused'],
  ['falta/', 'absence_late'], ['he', 'overtime_50'], ['he', 'overtime_60'], ['he', 'overtime_80'], ['he', 'overtime_100'],
  ['crédito', 'bank_credit'], ['débito', 'bank_debit'], ['crédito', 'comp_credit'], ['débito', 'comp_debit'],
]);

/** Totais do rodapé: rótulo normalizado → chave. */
const TOTAL_LABELS = Object.freeze([
  [/^horas? trabalhadas?$/, 'worked'],
  [/^horas? noturnas?$/, 'night'],
  [/^adicional noturno$/, 'night_bonus'],
  [/^horas? reduzidas?$/, 'reduced'],
  [/^horas? abonadas?$/, 'excused'],
  [/^horas? (de )?faltas?$/, 'absence'],
  [/^horas? (de )?atrasos?$/, 'late'],
  [/^extras? 50%$/, 'overtime_50'],
  [/^extras? 60%$/, 'overtime_60'],
  [/^extras? 80%$/, 'overtime_80'],
  [/^extras? 100%$/, 'overtime_100'],
  [/^falta atest.* manha$/, 'certificate_morning'],
  [/^falta atest.* tarde$/, 'certificate_afternoon'],
  [/^horas? credito no mes$/, 'bank_credit'],
  [/^horas? debito no mes$/, 'bank_debit'],
  [/^saldo atual banco( de)? horas$/, 'bank_balance'],
  [/^credito compensacao$/, 'comp_credit'],
  [/^debito compensacao$/, 'comp_debit'],
  [/^saldo horas compensacao$/, 'comp_balance'],
]);

const WEEKDAYS = new Set(['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SAB', 'SÁB']);
const DURATION = /^(-)?(\d{1,4}):([0-5]\d)(-)?$/;
const TIME = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;

export const fold = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();

/** "157:00" → 9420; "005:58-" e "-05:58" → -358; vazio ou inválido → null. */
export function parseDuration(value) {
  const match = String(value ?? '').trim().match(DURATION);
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] || match[4] ? -minutes : minutes;
}

/** Minutos → "7:30", "-5:58", "0:00". */
export function formatMinutes(minutes, { sign = false } = {}) {
  if (minutes == null || !Number.isFinite(minutes)) return '—';
  const value = Math.round(minutes);
  const abs = Math.abs(value);
  const text = `${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
  if (value < 0) return `−${text}`;
  return sign && value > 0 ? `+${text}` : text;
}

const toIsoDate = value => {
  const match = String(value || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
};

/** Agrupa os itens em linhas (mesma altura, tolerância de 2,5 pt), de cima para baixo e da esquerda para a direita. */
export function groupLines(items, tolerance = 2.5) {
  const clean = (items || [])
    .filter(item => item && String(item.str ?? '').trim())
    .map(item => ({ str: String(item.str).replace(/\s+/g, ' ').trim(), x: Number(item.x) || 0, y: Number(item.y) || 0, w: Math.max(0, Number(item.w) || 0) }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of clean) {
    const line = lines.find(row => Math.abs(row.y - item.y) <= tolerance);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

/** Separa a linha em blocos quando o espaço entre itens passa de `gap` pt. */
function segments(line, gap = 9) {
  const result = [];
  let current = null;
  for (const item of line.items) {
    if (current && item.x - current.end <= gap) {
      current.text += ` ${item.str}`;
      current.end = Math.max(current.end, item.x + item.w);
    } else {
      current = { text: item.str, x: item.x, end: item.x + item.w };
      result.push(current);
    }
  }
  return result;
}

const LABEL = /^([A-Za-zÀ-ÿ][\wÀ-ÿ .,/%½-]*?):\s*(.*)$/;
/** Valor após um rótulo da linha ("Cargo:" → "OPERADOR PRODUCAO I"), parando no próximo rótulo. */
function labelValue(lines, pattern) {
  for (const line of lines) {
    const parts = segments(line);
    const index = parts.findIndex(part => pattern.test(fold(part.text.split(':')[0])) && part.text.includes(':'));
    if (index < 0) continue;
    const values = [];
    const own = parts[index].text.slice(parts[index].text.indexOf(':') + 1).trim();
    if (own) values.push(own);
    for (const part of parts.slice(index + 1)) {
      if (LABEL.test(part.text)) break;
      values.push(part.text);
    }
    return values;
  }
  return null;
}

/** Divide um item com várias palavras, estimando o centro de cada palavra pela posição dos caracteres. */
function words(line) {
  const result = [];
  for (const item of line.items) {
    const total = item.str.length || 1;
    let offset = 0;
    for (const word of item.str.split(' ')) {
      if (word) result.push({ text: word, key: fold(word), center: item.x + item.w * ((offset + word.length / 2) / total) });
      offset += word.length + 1;
    }
  }
  return result;
}

function defaultCenters(pageWidth) {
  const scale = pageWidth > 0 ? pageWidth / DEFAULT_PAGE_WIDTH : 1;
  return Object.fromEntries(Object.entries(DEFAULT_CENTERS).map(([key, value]) => [key, value * scale]));
}

/** Centros das colunas a partir do cabeçalho da grade; cai no layout de referência se não reconhecer. */
export function columnCenters(header1, header2, pageWidth = DEFAULT_PAGE_WIDTH) {
  const fallback = defaultCenters(pageWidth);
  if (!header1) return { centers: fallback, fromHeader: false };
  const first = words(header1).filter(word => !['dt', 'sem', 'hor', 'marcacoes', 'de', 'ponto', 'atest', '1/2', 'per'].includes(word.key));
  const centers = {};
  let cursor = 0;
  for (const [expected, column] of HEADER_SEQUENCE) {
    while (cursor < first.length && fold(expected) !== first[cursor].key) cursor += 1;
    if (cursor >= first.length) return { centers: fallback, fromHeader: false };
    centers[column] = first[cursor].center;
    cursor += 1;
  }
  const second = header2 ? words(header2) : [];
  const morning = second.find(word => word.key === 'manha');
  const afternoon = second.find(word => word.key === 'tarde');
  centers.certificate_morning = morning?.center ?? (centers.absence_late + centers.overtime_50) / 2 - 8;
  centers.certificate_afternoon = afternoon?.center ?? (centers.absence_late + centers.overtime_50) / 2 + 8;
  const ordered = TIMECARD_COLUMNS.map(column => centers[column]);
  if (ordered.some((value, index) => !Number.isFinite(value) || index && value <= ordered[index - 1])) return { centers: fallback, fromHeader: false };
  return { centers, fromHeader: true };
}

function nearestColumn(centers, x) {
  let best = null;
  for (const column of TIMECARD_COLUMNS) {
    const distance = Math.abs(centers[column] - x);
    if (!best || distance < best.distance) best = { column, distance };
  }
  return best && best.distance <= 15 ? best.column : null;
}

/** Datas do período, para converter a coluna DT (dia do mês) em data completa. */
function periodDates(from, to) {
  if (!from || !to || from > to) return [];
  const dates = [];
  const cursor = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (cursor <= end && dates.length < 400) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export const timesOf = text => [...String(text || '').matchAll(TIME)].map(match => `${match[1].padStart(2, '0')}:${match[2]}`);

/**
 * Lê uma página do relatório. Retorna null quando a página não é um cartão de ponto.
 * @param {{ str: string, x: number, y: number, w: number }[]} items
 */
export function parseTimecardPage(items, { pageWidth = DEFAULT_PAGE_WIDTH, pageNumber = null } = {}) {
  const lines = groupLines(items);
  const text = lines.map(line => line.items.map(item => item.str).join(' ')).join('\n');
  if (!/cart[aã]o\s+(de\s+)?ponto/i.test(text) && !/marca[cç][oõ]es\s+de\s+ponto/i.test(text)) return null;

  const period = text.match(/per[ií]odo\s*:?\s*(\d{2}\/\d{2}\/\d{4})\s*(?:a|até|-)\s*(\d{2}\/\d{2}\/\d{4})/i);
  const from = toIsoDate(period?.[1]);
  const to = toIsoDate(period?.[2]);

  const headerIndex = lines.findIndex(line => line.items.some(item => fold(item.str) === 'dt') && line.items.some(item => ['sem', 'hor'].includes(fold(item.str))));
  const totalsIndex = lines.findIndex((line, index) => index > headerIndex && line.items.some(item => /^horas? trabalhadas?\s*:/.test(fold(item.str))));
  const top = lines.slice(0, headerIndex < 0 ? lines.length : headerIndex);

  const employeeValue = labelValue(top, /^empregado$/)?.join(' ') || '';
  const employeeMatch = employeeValue.match(/^(\d+)\s+(.+)$/);
  const employee = {
    code: employeeMatch ? employeeMatch[1] : /^\d+$/.test(employeeValue) ? employeeValue : '',
    name: (employeeMatch ? employeeMatch[2] : /^\d+$/.test(employeeValue) ? '' : employeeValue).trim(),
    role: labelValue(top, /^cargo$/)?.join(' ') || '',
    location: '',
    team: '',
    category: labelValue(top, /^categoria$/)?.[0]?.split(/\s{2,}/)[0]?.replace(/\s+[A-Z]$/, '') || '',
  };
  const location = labelValue(top, /^localizacao$/) || [];
  employee.location = location[0] || '';
  employee.team = location.slice(1).join(' ').trim();
  if (!employee.team && /^EQP\b/i.test(employee.location)) [employee.team, employee.location] = [employee.location, ''];

  const schedules = {};
  const scheduleStart = top.findIndex(line => line.items.some(item => /^hor[aá]rios?\s*:/i.test(item.str)));
  if (scheduleStart >= 0) {
    for (const line of top.slice(scheduleStart)) {
      const joined = line.items.map(item => item.str).join(' ');
      for (const match of joined.matchAll(/\b(\d{3,4})\s+((?:\d{1,2}:\d{2}\s*){2,})/g)) schedules[match[1].padStart(4, '0')] = timesOf(match[2]);
    }
  }

  const days = [];
  let columns = { centers: defaultCenters(pageWidth), fromHeader: false };
  if (headerIndex >= 0) {
    const header2 = lines[headerIndex + 1]?.items.some(item => /trabalhada|50%|bh/i.test(item.str)) ? lines[headerIndex + 1] : null;
    columns = columnCenters(lines[headerIndex], header2, pageWidth);
    const startRow = headerIndex + (header2 ? 2 : 1);
    const endRow = totalsIndex >= 0 ? totalsIndex : lines.length;
    const dates = periodDates(from, to);
    let cursor = 0;
    const numericStart = columns.centers.worked - 14;
    for (const line of lines.slice(startRow, endRow)) {
      const [dayItem, weekdayItem] = line.items;
      if (!dayItem || !/^\d{1,2}$/.test(dayItem.str) || dayItem.x > numericStart) continue;
      const weekday = weekdayItem && WEEKDAYS.has(weekdayItem.str.toUpperCase()) ? weekdayItem.str.toUpperCase().replace('SÁB', 'SAB') : '';
      const rest = line.items.slice(weekday ? 2 : 1);
      const codeItem = rest[0] && /^\d{3,4}$/.test(rest[0].str) && rest[0].x < numericStart ? rest[0] : null;
      const content = rest.slice(codeItem ? 1 : 0);
      const marks = content.filter(item => item.x < numericStart).map(item => item.str).join(' ');
      const values = Object.fromEntries(TIMECARD_COLUMNS.map(column => [column, 0]));
      const unread = [];
      for (const item of content.filter(item => item.x >= numericStart)) {
        const minutes = parseDuration(item.str);
        const column = minutes == null ? null : nearestColumn(columns.centers, item.x + item.w / 2);
        if (column) values[column] += minutes;
        else unread.push(item.str);
      }
      const dayNumber = Number(dayItem.str);
      let date = null;
      for (let index = cursor; index < dates.length; index += 1) {
        if (Number(dates[index].slice(8, 10)) === dayNumber) { date = dates[index]; cursor = index + 1; break; }
      }
      const punches = timesOf(marks);
      const note = marks.replace(TIME, ' ').replace(/\s+/g, ' ').trim();
      days.push({ date, day: dayNumber, weekday, code: codeItem ? codeItem.str.padStart(4, '0') : '', punches, note, values, unread });
    }
  }

  let totals = null;
  if (totalsIndex >= 0) {
    totals = {};
    for (const line of lines.slice(totalsIndex)) {
      const labels = line.items.map((item, index) => ({ item, index })).filter(({ item }) => item.str.includes(':') && !DURATION.test(item.str));
      for (const [position, { item, index }] of labels.entries()) {
        const label = fold(item.str.slice(0, item.str.lastIndexOf(':')));
        const key = TOTAL_LABELS.find(([pattern]) => pattern.test(label))?.[1];
        if (!key) continue;
        const own = parseDuration(item.str.slice(item.str.lastIndexOf(':') + 1));
        const limit = labels[position + 1]?.index ?? line.items.length;
        const valueItem = line.items.slice(index + 1, limit).find(candidate => DURATION.test(candidate.str));
        const value = own ?? (valueItem ? parseDuration(valueItem.str) : null);
        if (value != null) totals[key] = value;
      }
    }
    if (!Object.keys(totals).length) totals = null;
  }

  if (!employee.name && !employee.code && !days.length) return null;
  return { pageNumber, period: { from, to }, employee, schedules, days, totals, layout: { fromHeader: columns.fromHeader } };
}

const withoutDays = card => card.kind !== 'bank' && !card.days.length;

/**
 * Junta as páginas do mesmo colaborador e período (cartões longos podem ocupar mais de uma página)
 * e descarta cartões repetidos de arquivos diferentes. Cartão de ponto sem nenhum dia lido (tabela não
 * reconhecida) sai em `unread`: salvo, ele pareceria um mês sem faltas nem atrasos.
 */
export function mergeTimecards(pages) {
  const cards = [];
  const byKey = new Map();
  const duplicates = [];
  const unread = [];
  const describe = card => ({ name: card.employee.name, code: card.employee.code, source: card.source });
  for (const page of pages) {
    if (!page) continue;
    const identity = page.employee.code || fold(page.employee.name);
    const key = `${identity}|${page.period.from || ''}|${page.period.to || ''}`;
    const previous = byKey.get(key);
    // Continuação: mesma pessoa, mesmo arquivo, e a página anterior ainda não tinha os totais.
    if (previous && previous.source === page.source && !previous.totals) {
      const known = new Set(previous.days.map(day => day.date || `${day.day}`));
      previous.days.push(...page.days.filter(day => !known.has(day.date || `${day.day}`)));
      previous.totals = page.totals || previous.totals;
      Object.assign(previous.schedules, page.schedules);
      previous.pages.push(page.pageNumber);
      continue;
    }
    // Uma leitura boa vale mais que um cartão sem dias, venha antes ou depois dele.
    if (previous?.kind === 'bank' && withoutDays(page)) { unread.push(describe(page)); continue; }
    const replacesUnread = !!previous && withoutDays(previous) && !withoutDays(page);
    // O cartão de ponto (com os dias) vale mais que a linha do mesmo período num relatório só de banco de horas.
    if (replacesUnread || (previous && previous.kind === 'bank' && page.kind !== 'bank')) {
      const card = { ...page, id: key, schedules: { ...page.schedules }, days: [...page.days], pages: [page.pageNumber] };
      delete card.pageNumber;
      cards[cards.indexOf(previous)] = card;
      byKey.set(key, card);
      (replacesUnread ? unread : duplicates).push(describe(previous));
      continue;
    }
    if (previous) { duplicates.push({ name: page.employee.name, code: page.employee.code, source: page.source }); continue; }
    const card = { ...page, id: key, schedules: { ...page.schedules }, days: [...page.days], pages: [page.pageNumber] };
    delete card.pageNumber;
    byKey.set(key, card);
    cards.push(card);
  }
  unread.push(...cards.filter(withoutDays).map(describe));
  return { cards: cards.filter(card => !withoutDays(card)), duplicates, unread };
}

/** Marca, na lista de arquivos, os cartões de ponto que ficaram de fora por não ter nenhum dia lido. */
export function markUnreadFiles(files, unread) {
  return files.map(file => {
    const people = unread.filter(item => item.source === file.name);
    if (!people.length) return file;
    const cards = Math.max(0, (file.cards || 0) - people.length);
    if (!cards) return { ...file, cards, status: 'error', message: 'A tabela de dias não foi reconhecida; o cartão não entrou na carga' };
    return { ...file, cards, unread: people.map(({ name, code }) => ({ name, code })) };
  });
}
