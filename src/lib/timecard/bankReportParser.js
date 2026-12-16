// Leitura de PDF que traz só o banco de horas (sem as marcações do dia), para o mesmo botão do cartão de ponto.
// Os sistemas de ponto exportam esse relatório de dois jeitos, e os dois são aceitos:
//   1. Tabela, uma linha por colaborador, com cabeçalho "Saldo Anterior | Créditos | Débitos | Saldo Atual"
//      (ou parte dessas colunas). Cada valor só vale se cair sob uma coluna identificada no cabeçalho.
//   2. Bloco por colaborador: "Empregado: 123 NOME" e, abaixo, "Saldo Atual: 005:58-" (e anterior, créditos, débitos).
// Sem a coluna ou o rótulo do saldo, nada é lido: melhor não mostrar do que mostrar um saldo errado.
import { fold, groupLines, parseDuration } from './timecardParser.js';

const DURATION = /^-?\d{1,4}:[0-5]\d-?$/;
const DATE = /(\d{2})\/(\d{2})\/(\d{4})/g;
const toIso = (day, month, year) => `${year}-${month}-${day}`;
const clean = word => fold(word).replace(/[.:;,()]/g, '');

/** Palavras da linha com início, centro e fim estimados (um item do PDF pode trazer a linha inteira). */
function tokens(line) {
  const result = [];
  for (const item of line.items) {
    const total = item.str.length || 1;
    let offset = 0;
    for (const word of item.str.split(' ')) {
      // Matrícula colada no nome ("900203CARLA"): separa em duas palavras.
      const glued = word.match(/^(\d{3,12})(\p{L}.*)$/u);
      for (const part of glued ? [glued[1], glued[2]] : word ? [word] : []) {
        const at = item.x + item.w * (offset / total);
        const end = item.x + item.w * ((offset + part.length) / total);
        result.push({ text: part, key: clean(part), x: at, end, center: (at + end) / 2 });
        offset += part.length;
      }
      offset += 1;
    }
  }
  return result.sort((a, b) => a.x - b.x);
}

/** Agrupa palavras vizinhas (até 6 pt de espaço) em células, como os títulos de coluna de várias palavras. */
function cells(words, gap = 6) {
  const result = [];
  for (const word of [...words].sort((a, b) => a.x - b.x)) {
    const last = result[result.length - 1];
    if (last && word.x - last.end <= gap) { last.words.push(word); last.end = Math.max(last.end, word.end); }
    else result.push({ words: [word], x: word.x, end: word.end });
  }
  return result.map(cell => ({ ...cell, keys: cell.words.map(word => word.key), center: (cell.x + cell.end) / 2 }));
}

/** Junta o sinal solto ("005:58" "-") ao valor e lê a duração com sinal. */
function durations(words) {
  const result = [];
  words.forEach((word, index) => {
    if (!DURATION.test(word.text)) return;
    let value = parseDuration(word.text);
    const next = words[index + 1];
    const previous = words[index - 1];
    if (value > 0 && next?.text === '-' && next.x - word.center < 20) value = -value;
    if (value > 0 && previous?.text === '-' && word.center - previous.center < 20) value = -value;
    result.push({ ...word, value });
  });
  return result;
}

const COLUMN_WORDS = [
  ['previous', /^anterior(es)?$/],
  ['balance', /^(atual|final)$/],
  ['credit', /^(creditos?|positivas?|positivos?|entradas?)$/],
  ['debit', /^(debitos?|negativas?|negativos?|saidas?)$/],
];

const matches = (keys, column) => keys.some(key => COLUMN_WORDS.find(([name]) => name === column)[1].test(key));
/**
 * Colunas do cabeçalho da tabela; exige a coluna do saldo. O centro de cada coluna é o centro do título inteiro
 * ("Saldo Banco Horas", "Banco Positivo"), porque é por ele que os valores ficam alinhados.
 */
function headerColumns(words) {
  if (!words.some(word => word.key === 'saldo')) return null;
  const columns = {};
  for (const cell of cells(words)) {
    const column = cell.keys.includes('saldo') ? (matches(cell.keys, 'previous') ? 'previous' : 'balance')
      : matches(cell.keys, 'credit') ? 'credit' : matches(cell.keys, 'debit') ? 'debit' : null;
    if (column && columns[column] == null) columns[column] = cell.center;
  }
  return columns.balance != null ? columns : null;
}

function nearest(columns, center) {
  const entries = Object.entries(columns).sort((a, b) => a[1] - b[1]);
  let best = null;
  entries.forEach(([column, x], index) => {
    const gap = Math.min(...[entries[index - 1], entries[index + 1]].filter(Boolean).map(other => Math.abs(other[1] - x)), 120);
    // Tolerância: metade da distância até a coluna vizinha (mínimo 18 pt), para valores alinhados à direita.
    const distance = Math.abs(center - x);
    if (distance <= Math.max(18, gap / 2) && (!best || distance < best.distance)) best = { column, distance };
  });
  return best?.column || null;
}

const NOISE = /^(total|totais|subtotal|pagina|pag|emitido|impresso|gerado|assinatura)/;
const SECTION_CODE = /^\d+(\.\d+){2,}$/;
/**
 * Identificação à esquerda dos valores: matrícula e nome na primeira célula; depois dela, o código da seção
 * ("1.4.3.02.01.01.01.1") e a equipe ("EQP - INDUSTRIA LSM"), quando o relatório traz.
 */
function identity(words) {
  const parts = words.filter(word => !DURATION.test(word.text));
  const groups = cells(parts, 8);
  const first = groups.findIndex(group => group.words.some(word => /\p{L}/u.test(word.text)));
  if (first < 0) return { code: '', name: '', location: '', team: '' };
  const head = [];
  const rest = [];
  let inHead = true;
  for (const group of groups.slice(first)) {
    for (const word of group.words) {
      if (SECTION_CODE.test(word.text)) inHead = false;
      (inHead ? head : rest).push(word);
    }
    inHead = false;
  }
  const leading = groups.slice(0, first).flatMap(group => group.words);
  const codeWord = [...leading, ...head].find(word => /^\d{2,12}$/.test(word.text));
  const name = head.filter(word => word !== codeWord && /\p{L}/u.test(word.text)).map(word => word.text).join(' ').trim();
  const location = rest.find(word => SECTION_CODE.test(word.text))?.text || '';
  const team = rest.filter(word => !SECTION_CODE.test(word.text)).map(word => word.text).join(' ').replace(/^[-\s]+|[-\s]+$/g, '').trim();
  return { code: codeWord?.text.replace(/^0+(?=\d)/, '') || '', name, location, team };
}

function periodOf(text) {
  const folded = fold(text);
  const dates = [...text.matchAll(DATE)].map(match => toIso(match[1], match[2], match[3]));
  if (!dates.length) return { from: null, to: null };
  if (/periodo|de \d{2}\/\d{2}\/\d{4} (a|ate)/.test(folded) && dates.length >= 2) return { from: dates[0], to: dates[1] };
  if (/(data base|ate|posicao|saldo em|referencia)/.test(folded)) return { from: null, to: dates[0] };
  return { from: null, to: null };
}

const PERSON_LABEL = /^(empregado|funcionario|colaborador)$/;
const ANCHORS = [
  ['previous', (word, previous) => /^anterior(es)?$/.test(word.key) && previous?.key === 'saldo'],
  ['balance', (word, previous) => /^(atual|final)$/.test(word.key) && previous?.key === 'saldo'],
  // Créditos e débitos só como total ("Créditos:", "Total Créditos"), nunca o lançamento de um dia do extrato.
  ['credit', (word, previous) => /^creditos?$/.test(word.key) && (word.text.endsWith(':') || previous?.key === 'total')],
  ['debit', (word, previous) => /^debitos?$/.test(word.key) && (word.text.endsWith(':') || previous?.key === 'total')],
];

/** Formato 2: blocos por colaborador ("Empregado: 123 NOME") com rótulos ou uma mini tabela abaixo. */
function parseBlocks(lines, pageNumbers) {
  const entries = [];
  let current = null;
  let columns = null;
  lines.forEach((line, index) => {
    const words = tokens(line);
    const label = words.findIndex(word => PERSON_LABEL.test(word.key) && word.text.endsWith(':'));
    if (label >= 0) {
      const after = [];
      for (const word of words.slice(label + 1)) {
        if (word.text.endsWith(':') || DURATION.test(word.text)) break;
        after.push(word);
      }
      const who = identity(after);
      if (who.code || who.name) {
        current = { ...who, bank: {}, pageNumber: pageNumbers[index] };
        entries.push(current);
        columns = null;
      }
    }
    if (!current) return;
    const values = durations(words);
    const anchors = [];
    words.forEach((word, position) => {
      const found = ANCHORS.find(([, test]) => test(word, words[position - 1]));
      if (found) anchors.push({ column: found[0], center: word.center });
    });
    if (!values.length) {
      const header = headerColumns(words);
      if (header) columns = header;
      return;
    }
    if (anchors.length) {
      // Rótulo e valor na mesma linha: o valor é o primeiro depois do rótulo e antes do próximo rótulo.
      anchors.forEach((anchor, position) => {
        const limit = anchors[position + 1]?.center ?? Infinity;
        const value = values.find(item => item.center > anchor.center && item.center < limit);
        if (value && current.bank[anchor.column] == null) current.bank[anchor.column] = value.value;
      });
    } else if (columns && current.bank.balance == null) {
      for (const value of values) {
        const column = nearest(columns, value.center);
        if (column && current.bank[column] == null) current.bank[column] = value.value;
      }
    }
  });
  return entries.filter(entry => entry.bank.balance != null);
}

/** Formato 1: tabela com cabeçalho. */
function parseTable(lines, pageNumbers) {
  const entries = [];
  let columns = null;
  let total = null;
  lines.forEach((line, index) => {
    const words = tokens(line);
    const values = durations(words);
    if (!values.length) {
      const header = headerColumns(words);
      if (header) columns = header;
      else if (columns && !words.some(word => /\d/.test(word.text))) {
        // Cabeçalho em duas linhas ("Saldo" em cima, "Anterior" embaixo): completa as colunas.
        const merged = headerColumns([...tokens(lines[index - 1] || { items: [] }), ...words].sort((a, b) => a.center - b.center));
        if (merged && Object.keys(merged).length > Object.keys(columns).length) columns = merged;
      }
      return;
    }
    if (!columns) return;
    const who = identity(words.filter(word => word.center < values[0].center));
    const bank = {};
    for (const value of values) {
      const column = nearest(columns, value.center);
      if (column && bank[column] == null) bank[column] = value.value;
    }
    // "Total Geral": guarda para conferir a soma das linhas lidas.
    if (/^total/.test(fold(who.name)) || /^total/.test(fold(who.team))) { if (bank.balance != null) total = bank; return; }
    if ((!who.code && who.name.split(' ').length < 2) || NOISE.test(fold(who.name))) return;
    if (bank.balance != null) entries.push({ ...who, bank, pageNumber: pageNumbers[index] });
  });
  if (total && entries.length) {
    const sum = column => entries.reduce((acc, entry) => acc + (entry.bank[column] ?? 0), 0);
    const ok = ['balance', 'credit', 'debit'].every(column => total[column] == null || entries.every(entry => entry.bank[column] == null) || sum(column) === total[column]);
    entries.forEach(entry => { entry.totalCheck = ok ? 'ok' : 'mismatch'; });
  }
  return entries;
}

/**
 * Lê as páginas de um PDF de banco de horas. Cada página: { items, pageNumber }.
 * Retorna os colaboradores com saldo (e anterior, créditos e débitos quando o relatório traz).
 */
export function parseBankReport(pages) {
  const lines = [];
  const pageNumbers = [];
  for (const page of pages) {
    for (const line of groupLines(page.items)) { lines.push(line); pageNumbers.push(page.pageNumber); }
  }
  const text = lines.map(line => line.items.map(item => item.str).join(' ')).join('\n');
  if (!/banco\s+de\s+horas|saldo/i.test(fold(text))) return [];
  const period = periodOf(lines.slice(0, 12).map(line => line.items.map(item => item.str).join(' ')).join(' '));
  const blocks = parseBlocks(lines, pageNumbers);
  const found = blocks.length ? blocks : parseTable(lines, pageNumbers);
  const seen = new Set();
  return found.filter(entry => {
    const key = entry.code || fold(entry.name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(entry => ({
    kind: 'bank',
    pageNumber: entry.pageNumber,
    period,
    employee: { code: entry.code, name: entry.name, role: '', location: entry.location || '', team: entry.team || '', category: '' },
    schedules: {},
    days: [],
    totals: { bank_balance: entry.bank.balance, bank_previous: entry.bank.previous ?? null, bank_credit: entry.bank.credit ?? null, bank_debit: entry.bank.debit ?? null },
    layout: { fromHeader: true, totalCheck: entry.totalCheck || null },
  }));
}
