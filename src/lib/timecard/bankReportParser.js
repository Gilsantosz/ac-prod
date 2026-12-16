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

/** Palavras da linha com o centro estimado de cada uma (um item do PDF pode trazer a linha inteira). */
function tokens(line) {
  const result = [];
  for (const item of line.items) {
    const total = item.str.length || 1;
    let offset = 0;
    for (const word of item.str.split(' ')) {
      if (word) result.push({ text: word, key: clean(word), center: item.x + item.w * ((offset + word.length / 2) / total), x: item.x + item.w * (offset / total) });
      offset += word.length + 1;
    }
  }
  return result;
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

/** Colunas do cabeçalho da tabela; exige a coluna do saldo. */
function headerColumns(words) {
  if (!words.some(word => word.key === 'saldo')) return null;
  const columns = {};
  words.forEach((word, index) => {
    const found = COLUMN_WORDS.find(([, pattern]) => pattern.test(word.key));
    if (found) {
      const [column] = found;
      const previous = words[index - 1];
      // "Saldo Anterior" e "Saldo Atual": o centro da coluna fica entre as duas palavras.
      const center = previous?.key === 'saldo' && word.center - previous.center < 70 ? (word.center + previous.center) / 2 : word.center;
      if (columns[column] == null) columns[column] = center;
    } else if (word.key === 'saldo' && !COLUMN_WORDS.some(([, pattern]) => pattern.test(words[index + 1]?.key || '')) && columns.balance == null) {
      columns.balance = word.center;
    }
  });
  return columns.balance != null && Object.keys(columns).length >= 1 ? columns : null;
}

function nearest(columns, center) {
  const entries = Object.entries(columns).sort((a, b) => a[1] - b[1]);
  let best = null;
  entries.forEach(([column, x], index) => {
    const gap = Math.min(...[entries[index - 1], entries[index + 1]].filter(Boolean).map(other => Math.abs(other[1] - x)), 120);
    const distance = Math.abs(center - x);
    if (distance <= Math.max(18, gap / 2) && (!best || distance < best.distance)) best = { column, distance };
  });
  return best?.column || null;
}

const NOISE = /^(total|totais|subtotal|pagina|pag|emitido|impresso|gerado|assinatura)/;
/** Identificação do colaborador à esquerda dos valores: matrícula (só números) e nome. */
function identity(words) {
  const parts = words.filter(word => !DURATION.test(word.text) && word.text !== '-');
  const codeWord = parts.find(word => /^\d{2,12}$/.test(word.text));
  const name = parts.filter(word => word !== codeWord && /\p{L}/u.test(word.text)).map(word => word.text).join(' ').trim();
  return { code: codeWord?.text.replace(/^0+(?=\d)/, '') || '', name };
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
    if ((!who.code && who.name.split(' ').length < 2) || NOISE.test(fold(who.name))) return;
    const bank = {};
    for (const value of values) {
      const column = nearest(columns, value.center);
      if (column && bank[column] == null) bank[column] = value.value;
    }
    if (bank.balance != null) entries.push({ ...who, bank, pageNumber: pageNumbers[index] });
  });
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
    employee: { code: entry.code, name: entry.name, role: '', location: '', team: '', category: '' },
    schedules: {},
    days: [],
    totals: { bank_balance: entry.bank.balance, bank_previous: entry.bank.previous ?? null, bank_credit: entry.bank.credit ?? null, bank_debit: entry.bank.debit ?? null },
    layout: { fromHeader: true },
  }));
}
