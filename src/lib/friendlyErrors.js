import { plainCellName } from '@/lib/cellNames';

// Mensagens do banco e da rede em português. O banco devolve o texto do Postgres em inglês
// ("duplicate key value violates unique constraint…") ou um código do sistema (HR_…, CAP_…, WORKSPACE_…);
// nada disso pode chegar a quem está usando a tela.

const CONSTRAINTS = {
  production_machines_name_cell_name_key: 'Já existe uma máquina ou posto com este nome nesta célula.',
  cells_name_key: 'Já existe uma célula com este nome.',
  cells_sector_canonical_name_key: 'Já existe uma célula com este nome neste setor.',
  uq_operators_login_name_lower: 'Este login já está em uso por outro colaborador.',
  uq_operators_registration_norm: 'Esta matrícula já está em uso por outro colaborador.',
  hr_employees_employer_id_corporate_id_key: 'Esta matrícula já está cadastrada para outro colaborador.',
  hr_employees_operator_id_key: 'Este operador já está ligado a outro colaborador.',
  cap_machine_types_sector_id_name_key: 'Já existe um tipo de máquina com este nome.',
  cap_shift_templates_sector_id_code_key: 'Este turno já está cadastrado.',
  production_daily_goals_date_shift_cell_name_metric_unit_key: 'Já existe uma meta desta célula para este dia, turno e unidade.',
  production_machine_goals_revision_key: 'Já existe uma meta desta máquina para este dia, turno e unidade.',
  production_machine_goals_real_within_nominal_check: 'A capacidade real não pode ser maior que a nominal.',
  production_machine_goals_capacity_check: 'A capacidade real precisa ser maior que zero.',
  production_machine_goals_nominal_capacity_check: 'A capacidade nominal precisa ser maior que zero.',
  production_machine_goals_target_check: 'A meta não pode ser negativa.',
  production_machine_goals_metric_unit_check: 'Escolha peças, metros, chapas, capas ou volumes como unidade.',
};

const CODES = {
  WORKSPACE_WRITE_DENIED: 'Este cadastro é de outro setor, ou o seu acesso ao setor não permite alterá-lo. Confira o setor escolhido no alto da tela.',
  WORKSPACE_PARENT_DENIED: 'A célula ou a máquina escolhida pertence a outro setor. Confira o setor escolhido no alto da tela.',
  WORKSPACE_CONFLICTING_LINEAGE: 'Os dados escolhidos são de setores diferentes. Use célula, máquina e colaborador do mesmo setor.',
  WORKSPACE_PARENT_UNASSIGNED: 'Um dos cadastros escolhidos ainda não está ligado a um setor. Ligue-o em Setores antes de salvar.',
  WORKSPACE_READING_SCOPE_REQUIRED: 'Escolha o setor antes de registrar a leitura.',
  WORKSPACE_ACCESS_DENIED: 'Seu perfil não tem acesso a este setor.',
  HR_COMMAND_DENIED: 'Seu perfil não tem autorização para alterar cadastros de pessoas neste setor.',
  HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE: 'Este colaborador é de outra equipe. Peça ao gestor dele ou a um administrador para alterar.',
  HR_OPERATOR_OUTSIDE_SECTOR: 'Este operador não está ligado ao setor escolhido.',
  HR_RESOURCE_OUTSIDE_SECTOR: 'Este cadastro pertence a outro setor.',
  HR_EMPLOYER_OUTSIDE_SECTOR: 'A empresa escolhida não pertence a este setor.',
  HR_EMPLOYEE_ALREADY_LINKED: 'Este operador já está ligado a outro colaborador.',
  HR_STALE_REVISION: 'Outra pessoa alterou este cadastro enquanto você editava. Atualize a página e confira antes de salvar de novo.',
  HR_IDEMPOTENCY_CONFLICT: 'Este envio já foi usado com outros dados. Atualize a página e salve de novo.',
  HR_INVALID_REQUEST: 'Os dados enviados estão incompletos. Atualize a página e tente de novo.',
  HR_CELL_OUTSIDE_SCOPE: 'A célula escolhida não pertence a este setor.',
  HR_MACHINE_OUTSIDE_SCOPE: 'A máquina escolhida não pertence à célula informada.',
  HR_CALENDAR_OUTSIDE_SECTOR: 'O calendário escolhido não pertence a este setor.',
  HR_DUPLICATE_CALENDAR_DATE: 'Este dia já está no calendário.',
  HR_INVALID_CALENDAR: 'Confira os dias do calendário: há data repetida ou incompleta.',
  HR_INVALID_TIMEZONE: 'O fuso horário informado não existe. Use America/Sao_Paulo.',
  HR_BREAK_INTERVALS_REQUIRED: 'Informe o início e o fim de cada intervalo da jornada.',
  HR_BREAK_DURATION_MISMATCH: 'Os intervalos informados não somam a duração da pausa.',
  HR_INVALID_BREAK_INTERVAL: 'Um intervalo está fora do horário da jornada.',
  HR_CELL_IDENTITY_MISMATCH: 'O nome da célula mudou. Atualize a página e escolha a célula de novo.',
  HR_PROFILE_OUTSIDE_SECTOR: 'Este usuário não tem acesso ao setor escolhido.',
  HR_SKILL_OUTSIDE_SECTOR: 'A competência escolhida não pertence a este setor.',
  HR_RESTRICTED_ABSENCE_TYPE: 'Este tipo de ausência só pode ser lançado pelo RH.',
  HR_SUPERVISOR_ADMIN_REQUIRED: 'Só um administrador pode definir o gestor nesta importação.',
  HR_VACATION_CHANGE_REASON_REQUIRED: 'Informe o motivo da mudança nas férias.',
  CAP_ALREADY_MOVED: 'Esta pessoa já foi remanejada para este posto neste dia e turno. Atualize o painel para ver a escala nova.',
  CAP_MOVE_TOO_LONG: 'Este remanejamento passa do tempo do turno. Atualize o painel e tente de novo.',
  CAP_ACCESS_DENIED: 'Seu perfil não tem permissão para esta ação de capacidade neste setor.',
  TIMECARD_INVALID: 'A leitura do cartão de ponto não pôde ser salva. Confira os arquivos e tente de novo.',
  TIMECARD_NOT_FOUND: 'Esta leitura do cartão de ponto não existe mais. Atualize a página.',
};

const SQLSTATES = {
  23505: 'Já existe um cadastro igual. Confira o nome ou abra o cadastro que já existe.',
  23503: 'Este cadastro está em uso em outros registros. Desative em vez de excluir, ou confira o item escolhido.',
  23514: 'Algum valor ficou fora do permitido. Confira os números informados.',
  23502: 'Falta preencher um campo obrigatório.',
  '22P02': 'Um dos dados está em formato inválido. Confira os campos.',
  22003: 'Um dos números é grande demais. Confira os campos.',
  22007: 'Uma das datas ou horários está em formato inválido.',
  42501: 'Seu perfil não tem permissão para esta ação neste setor.',
  57014: 'A operação demorou mais que o limite. Tente de novo em instantes.',
  40001: 'Outra pessoa salvou ao mesmo tempo. Atualize a página e tente de novo.',
  '40P01': 'Outra pessoa salvou ao mesmo tempo. Tente de novo.',
  '55P03': 'O cadastro está sendo alterado por outra pessoa. Tente de novo em instantes.',
  PGRST116: 'O cadastro não foi encontrado, ou o seu acesso não permite abri-lo. Atualize a página.',
  PGRST301: 'Sua sessão expirou. Entre de novo.',
};

// Trechos em inglês reconhecidos no texto, na ordem em que devem ser testados.
const FRAGMENTS = [
  [/duplicate key value violates unique constraint(?: \\?"[^"]*")?/i, SQLSTATES[23505]],
  [/(?:insert or )?(?:update|delete)(?: or delete)? on table .*violates foreign key constraint.*/i, SQLSTATES[23503]],
  [/new row (?:for relation \S+ )?violates (?:row-level security policy).*/i, SQLSTATES[42501]],
  [/new row for relation .*violates check constraint.*/i, SQLSTATES[23514]],
  [/null value in column .*violates not-null constraint.*/i, SQLSTATES[23502]],
  [/invalid input syntax for .*/i, SQLSTATES['22P02']],
  [/permission denied(?: for .*)?/i, SQLSTATES[42501]],
  [/canceling statement due to (?:statement timeout|lock timeout).*/i, SQLSTATES[57014]],
  [/deadlock detected.*/i, SQLSTATES['40P01']],
  [/(?:JSON object requested, multiple \(or no\) rows returned|Cannot coerce the result to a single JSON object).*/i, SQLSTATES.PGRST116],
  [/JWT (?:expired|is expired).*|invalid JWT.*/i, SQLSTATES.PGRST301],
  [/(?:TypeError: )?(?:Failed to fetch|NetworkError when attempting to fetch resource|Load failed|network request failed).*/i, 'Sem conexão com o servidor. Confira a internet e tente de novo; o que você preencheu continua na tela.'],
];

const CODE_PATTERN = /\b(?:HR|CAP|WORKSPACE|TIMECARD)_[A-Z0-9_]{3,}\b/;
const constraintIn = (text) => Object.keys(CONSTRAINTS).find((name) => text.includes(name));

/** Troca o trecho técnico por português e mantém o começo da frase ("Erro ao cadastrar célula: …"). */
export function translateTechnicalText(value) {
  const text = String(value ?? '');
  const constraint = constraintIn(text);
  for (const [pattern, message] of FRAGMENTS) {
    const match = pattern.exec(text);
    if (match) return `${text.slice(0, match.index)}${constraint ? CONSTRAINTS[constraint] : message}`.trim();
  }
  if (constraint) return CONSTRAINTS[constraint];
  const code = CODE_PATTERN.exec(text);
  if (code) return `${text.slice(0, code.index)}${CODES[code[0]] || `Não foi possível concluir (código ${code[0]}). Atualize a página e tente de novo; se repetir, informe este código ao administrador.`}`.trim();
  return text;
}

/** Mensagem para mostrar a partir de um erro do banco, da rede ou do próprio sistema. */
export function friendlyErrorMessage(error, fallback = 'Não foi possível concluir. Tente de novo.') {
  const text = typeof error === 'string' ? error : String(error?.message ?? '');
  const constraint = constraintIn(`${text} ${error?.details ?? ''}`);
  if (constraint) return CONSTRAINTS[constraint];
  const translated = translateTechnicalText(text);
  if (translated !== text) return translated;
  // Mensagem escrita pelo sistema (RAISE em português) vale mais que a genérica do código.
  if (text && !isEnglishDatabaseText(text)) return plainCellName(text);
  return SQLSTATES[error?.code] || fallback;
}

// Texto do Postgres/PostgREST que não está na lista acima: sem acento e com palavras só do inglês técnico.
function isEnglishDatabaseText(text) {
  return /\b(?:relation|column|function|constraint|syntax error|does not exist|could not|schema cache|violates|unexpected|undefined|is not a function|cannot read propert)/i.test(text)
    && !/[áàâãéêíóôõúç]/i.test(text);
}

/**
 * Rede de proteção para todas as telas: o aviso de erro que ainda carregar texto técnico sai em português.
 * Instalada uma vez, na abertura do sistema.
 */
export function installFriendlyToasts(toast) {
  if (!toast?.error || toast.error.friendly) return;
  const original = toast.error;
  const friendly = (message, options) => original(
    typeof message === 'string' ? translateTechnicalText(message) : message,
    typeof options?.description === 'string' ? { ...options, description: translateTechnicalText(options.description) } : options,
  );
  friendly.friendly = true;
  toast.error = friendly;
}
