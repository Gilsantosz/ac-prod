// Cadastro de operadores por planilha (Gestão de Operadores).
// Cada linha vira o mesmo cadastro do "Novo Operador": nome, matrícula (também a senha da coleta),
// célula ou área, máquina, turno e horário. Nada é gravado aqui: o plano mostra o que entra,
// o que já existe e o que precisa de correção, e o diálogo envia linha a linha.
import { generateOperatorLogin } from '@/lib/peopleOperatorLink';
import { officialShiftTimes } from '@/lib/shiftClock';
import { decodeCsv } from '@/lib/csvText';

export const IMPORT_LIMIT = 500;
export const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];

/** Colunas reconhecidas e os nomes aceitos no cabeçalho (sem acento e sem diferença de maiúsculas). */
export const COLUMNS = {
  name: ['nome', 'nome completo', 'colaborador', 'funcionario', 'operador', 'empregado'],
  corporate_id: ['matricula', 'matr', 'registro', 'cracha', 'codigo', 're', 'chapa', 'id funcionario'],
  cell: ['celula', 'celula principal', 'setor', 'area', 'posto', 'linha', 'departamento', 'local'],
  machine: ['maquina', 'maquina principal', 'equipamento', 'recurso'],
  shift: ['turno'],
  start: ['entrada', 'inicio', 'hora inicio', 'horario inicio', 'inicio do turno', 'hora entrada'],
  end: ['saida', 'fim', 'termino', 'hora fim', 'horario fim', 'fim do turno', 'hora saida'],
  employer: ['empresa', 'empregador', 'razao social'],
  job_title: ['cargo', 'funcao'],
  contact_phone: ['telefone', 'celular', 'whatsapp', 'fone'],
  contact_email: ['email', 'e mail'],
  replacement: ['reposicao', 'pode repor', 'acesso reposicao'],
};
export const COLUMN_LABELS = {
  name: 'Nome', corporate_id: 'Matrícula', cell: 'Célula ou área', machine: 'Máquina', shift: 'Turno', start: 'Entrada', end: 'Saída',
  employer: 'Empresa', job_title: 'Cargo', contact_phone: 'Telefone', contact_email: 'E-mail', replacement: 'Reposição',
};
export const TEMPLATE_HEADERS = ['Nome', 'Matrícula', 'Célula', 'Máquina', 'Turno', 'Entrada', 'Saída', 'Empresa', 'Cargo', 'Telefone', 'E-mail', 'Reposição'];
export const TEMPLATE_EXAMPLE = ['Maria Exemplo da Silva', '900101', 'Embalagem', '', '1º Turno', '06:00', '14:45', '', 'Auxiliar de produção', '', '', 'Não'];

export const fold = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Posição de cada coluna conhecida no cabeçalho. */
export function mapHeader(header = []) {
  const map = {};
  header.forEach((cell, index) => {
    const key = fold(cell);
    if (!key) return;
    for (const [field, aliases] of Object.entries(COLUMNS)) {
      if (map[field] != null) continue;
      if (aliases.includes(key) || aliases.some((alias) => alias.length > 3 && key.startsWith(`${alias} `))) { map[field] = index; break; }
    }
  });
  return map;
}

/** Acha a linha de cabeçalho (até a 10ª) e devolve as linhas de dados como objetos. */
export function rowsFromSheet(matrix = []) {
  const limit = Math.min(matrix.length, 10);
  for (let index = 0; index < limit; index += 1) {
    const columns = mapHeader(matrix[index] || []);
    if (columns.name != null && columns.corporate_id != null) {
      const rows = [];
      for (let line = index + 1; line < matrix.length; line += 1) {
        const raw = matrix[line] || [];
        if (!raw.some((value) => clean(value))) continue;
        const row = { line: line + 1 };
        for (const [field, column] of Object.entries(columns)) row[field] = raw[column];
        rows.push(row);
      }
      return { columns, rows, headerLine: index + 1 };
    }
  }
  return { columns: {}, rows: [], headerLine: null, error: 'Não encontrei as colunas "Nome" e "Matrícula" nas 10 primeiras linhas da planilha.' };
}

const fileBuffer = (file) => (typeof file.arrayBuffer === 'function' ? file.arrayBuffer() : new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(file);
}));

/** Lê a primeira aba com conteúdo do arquivo (xlsx, xls, csv). */
export async function readOperatorWorkbook(file, { loadSpreadsheet = () => import('xlsx') } = {}) {
  const XLSX = await loadSpreadsheet();
  const buffer = await fileBuffer(file);
  // CSV lido como texto: mantém os acentos do cabeçalho e o zero à esquerda da matrícula.
  const workbook = /\.csv$/i.test(file.name || '') ? XLSX.read(decodeCsv(buffer), { type: 'string', raw: true }) : XLSX.read(buffer, { type: 'array', cellDates: true });
  let headerOnly = false;
  for (const name of workbook.SheetNames) {
    const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true, defval: '' });
    const parsed = rowsFromSheet(matrix);
    if (parsed.rows.length) return { ...parsed, sheet: name };
    if (parsed.headerLine) headerOnly = true;
  }
  return { columns: {}, rows: [], headerLine: null, error: headerOnly
    ? 'A planilha tem as colunas "Nome" e "Matrícula", mas nenhuma linha preenchida.'
    : 'Não encontrei as colunas "Nome" e "Matrícula" nas 10 primeiras linhas da planilha.' };
}

/** "1º Turno", "T2", "2", "Turno 3", "segundo" → rótulo do sistema. */
export function parseShift(value) {
  const key = fold(value);
  if (!key) return null;
  const words = { primeiro: '1', segundo: '2', terceiro: '3' };
  const match = key.match(/(?:^|\D)([123])(?:\D|$)/) || key.match(/^t\s?([123])$/);
  const digit = match?.[1] || Object.entries(words).find(([word]) => key.includes(word))?.[1];
  return digit ? `${digit}º Turno` : null;
}

/** "06:00", "6h", "6:00:00", 0.25 (hora do Excel) ou Date → "HH:MM". */
export function parseClock(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
  if (typeof value === 'number' && value >= 0 && value < 1) {
    const minutes = Math.round(value * 1440) % 1440;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }
  const match = String(value).trim().toLowerCase().match(/^(\d{1,2})(?:\s*[:h]\s*(\d{2}))?(?::\d{2})?\s*h?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] || 0);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Matrícula: só números (planilhas às vezes guardam como número com ".0"). */
export function parseCorporateId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  const text = clean(value).replace(/\.0+$/, '');
  return /^[0-9]{1,40}$/.test(text) ? text : (text.replace(/[\s.-]/g, '').match(/^[0-9]{1,40}$/) || [null])[0];
}

const yes = (value) => ['sim', 's', 'x', 'yes', 'true', '1', 'verdadeiro'].includes(fold(value));

/** Horário padrão do turno: o configurado na Capacidade (T1/T2/T3) ou o padrão do sistema. */
export function shiftDefaults(shift, templates = []) {
  const code = `T${String(shift).charAt(0)}`;
  const template = (templates || []).find((row) => row.code === code && row.active !== false);
  if (template?.starts && template?.ends) return { start: String(template.starts).slice(0, 5), end: String(template.ends).slice(0, 5), source: 'capacidade' };
  // Jornada oficial do turno, com os minutos (06:00–14:45, 14:15–23:00, 21:45–06:30).
  const official = officialShiftTimes(shift) || officialShiftTimes('1º Turno');
  return { start: official.start, end: official.end, source: 'padrao' };
}

/** Identificador estável por setor e matrícula: reenviar a mesma linha não cria outro colaborador. */
export async function importRequestId(sectorId, corporateId) {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(`operador_planilha|${sectorId}|${corporateId}`))).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const IMPORT_STATUS = {
  ready: 'Pronto para cadastrar',
  link: 'Pronto · liga ao cadastro de pessoas',
  exists: 'Já cadastrado',
  duplicate: 'Repetido na planilha',
  error: 'Corrigir na planilha',
};

/**
 * Plano da importação.
 * context: { cells, machines, operators, candidates, employers, personnelAvailable, shiftTemplates }
 * Devolve { items: [{ line, name, corporate_id, status, problems, notes, payload }], counts }.
 */
export function buildOperatorImportPlan(rows, context = {}) {
  const cells = context.cells || [];
  const machines = context.machines || [];
  const operators = context.operators || [];
  const candidates = context.candidates || [];
  const employers = context.employers || [];
  const personnel = context.personnelAvailable === true;
  const cellByName = new Map(cells.map((cell) => [fold(cell.name), cell]));
  const existingIds = new Set([...operators.map((row) => row.corporate_id), ...candidates.filter((row) => row.operator_id).map((row) => row.corporate_id)].filter(Boolean).map(String));
  const looseCandidates = new Map(candidates.filter((row) => !row.operator_id && row.corporate_id).map((row) => [String(row.corporate_id), row]));
  const takenLogins = operators.map((row) => row.login_name).filter(Boolean);
  const seen = new Set();
  const items = (rows || []).slice(0, IMPORT_LIMIT).map((row) => {
    const problems = [];
    const notes = [];
    const name = clean(row.name);
    const corporateId = parseCorporateId(row.corporate_id);
    if (!name) problems.push('Falta o nome.');
    if (!corporateId) problems.push(clean(row.corporate_id) ? `Matrícula "${clean(row.corporate_id)}" precisa ter só números.` : 'Falta a matrícula.');
    const base = { line: row.line, name: name || '—', corporate_id: corporateId || clean(row.corporate_id) || '—' };
    if (corporateId && existingIds.has(corporateId)) return { ...base, status: 'exists', problems: [], notes: ['Já existe operador com esta matrícula. Para mudar, use Editar.'] };
    if (corporateId && seen.has(corporateId)) return { ...base, status: 'duplicate', problems: [], notes: ['A mesma matrícula aparece em uma linha anterior.'] };
    if (corporateId) seen.add(corporateId);

    const cellText = clean(row.cell);
    const cell = cellText ? cellByName.get(fold(cellText)) : null;
    let areaName = '';
    if (!cellText) problems.push('Falta a célula ou área.');
    else if (!cell) {
      if (personnel) { areaName = cellText; notes.push(`"${cellText}" não é uma célula cadastrada: entra como área (colaborador administrativo).`); }
      else problems.push(`Célula "${cellText}" não encontrada.`);
    }
    let machine = null;
    const machineText = clean(row.machine);
    if (machineText) {
      if (!cell) problems.push('Máquina informada sem célula cadastrada.');
      else {
        machine = machines.find((item) => item.cell_id === cell.id && fold(item.name) === fold(machineText)) || null;
        if (!machine) problems.push(`Máquina "${machineText}" não encontrada na célula ${cell.name}.`);
      }
    }
    const shift = parseShift(row.shift);
    if (!shift) problems.push(clean(row.shift) ? `Turno "${clean(row.shift)}" não reconhecido (use 1º, 2º ou 3º Turno).` : 'Falta o turno.');
    const defaults = shift ? shiftDefaults(shift, context.shiftTemplates) : null;
    const startText = clean(row.start);
    const endText = clean(row.end);
    const start = parseClock(row.start) || (startText ? null : defaults?.start);
    const end = parseClock(row.end) || (endText ? null : defaults?.end);
    if (startText && !parseClock(row.start)) problems.push(`Entrada "${startText}" inválida (use hh:mm).`);
    if (endText && !parseClock(row.end)) problems.push(`Saída "${endText}" inválida (use hh:mm).`);
    if (shift && (!startText || !endText) && defaults) notes.push(`Horário do ${shift} ${defaults.source === 'capacidade' ? 'configurado na Capacidade' : 'padrão'}: ${start}–${end}.`);
    if (start && end && start === end) problems.push('Entrada e saída iguais.');

    let employerId = '';
    const employerText = clean(row.employer);
    if (personnel) {
      if (employerText) {
        const wanted = fold(employerText);
        const employer = employers.find((item) => [item.name, item.establishment_name, `${item.name} ${item.establishment_name || ''}`].some((label) => fold(label) === wanted));
        if (employer) employerId = employer.id;
        else problems.push(`Empresa "${employerText}" não encontrada.`);
      } else if (employers.length === 1) employerId = employers[0].id;
      else if (employers.length > 1) problems.push('Informe a empresa (há mais de uma cadastrada).');
    }
    const email = clean(row.contact_email);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) problems.push(`E-mail "${email}" inválido.`);

    const linked = corporateId ? looseCandidates.get(corporateId) : null;
    if (linked) notes.push(`Liga ao colaborador já cadastrado em Pessoas (${linked.name}).`);
    if (problems.length) return { ...base, status: 'error', problems, notes };

    const station = machine?.name || cell?.name || areaName;
    const login = generateOperatorLogin(name, station, takenLogins);
    if (!login) return { ...base, status: 'error', problems: ['Não foi possível gerar o login. Confira o nome e a célula.'], notes };
    takenLogins.push(login);
    const payload = {
      ...(personnel ? {
        employee_id: linked?.id || null, employee_revision: linked?.revision ?? null,
        corporate_id: corporateId, employer_id: employerId, job_title: clean(row.job_title), contact_phone: clean(row.contact_phone),
        contact_email: email, area_name: areaName,
      } : {}),
      name,
      login_name: login,
      registration: corporateId,
      shift,
      shift_start_time: `${start}:00`,
      shift_end_time: `${end}:00`,
      primary_cell_id: cell?.id || null,
      primary_machine_id: machine?.id || null,
      cell_ids: cell ? [cell.id] : [],
      machine_ids: machine ? [machine.id] : [],
      replacement_enabled: yes(row.replacement),
      active: true,
    };
    return { ...base, status: linked ? 'link' : 'ready', problems: [], notes, login, cell: cell?.name || areaName, machine: machine?.name || '', shift, start, end, payload };
  });
  const counts = Object.fromEntries(Object.keys(IMPORT_STATUS).map((status) => [status, items.filter((item) => item.status === status).length]));
  return { items, counts, toCreate: counts.ready + counts.link, truncated: (rows || []).length > IMPORT_LIMIT };
}

/** Planilha modelo com o cabeçalho e uma linha de exemplo fictícia. */
export async function downloadOperatorTemplate({ loadSpreadsheet = () => import('xlsx') } = {}) {
  const XLSX = await loadSpreadsheet();
  const sheet = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS, TEMPLATE_EXAMPLE]);
  sheet['!cols'] = TEMPLATE_HEADERS.map((header) => ({ wch: Math.max(12, header.length + 4) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Operadores');
  const help = XLSX.utils.aoa_to_sheet([
    ['Como preencher'],
    ['Nome e Matrícula são obrigatórios. A matrícula (só números) também é a senha da coleta.'],
    ['Célula: igual ao nome cadastrado no sistema. Se não for uma célula, entra como área (colaborador administrativo).'],
    ['Turno: 1º, 2º ou 3º Turno (também vale T1, T2, 1, 2...). Entrada e saída em branco usam o horário do turno.'],
    ['Máquina, Empresa, Cargo, Telefone, E-mail e Reposição (Sim/Não) são opcionais.'],
    ['Matrículas que já têm operador são ignoradas: para mudar, use Editar na tela.'],
  ]);
  XLSX.utils.book_append_sheet(book, help, 'Instruções');
  XLSX.writeFile(book, 'modelo-cadastro-operadores.xlsx');
}
