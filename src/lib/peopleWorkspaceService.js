import { peopleCommandRequest } from "./peopleCommandTransport";
import { supabase } from "@/lib/supabaseClient";
import {
  getWorkspaceContext,
  workspaceError,
} from "@/lib/sectorWorkspaceRuntime.mjs";
import { fetchGoalProgressContext } from "@/lib/goalProgress";
import { buildPeopleCapacitySnapshot } from "@/lib/peopleCapacitySnapshot";
import { profileAuthorizationRevision } from "@/lib/profileAuthorizationRevision";

export const PEOPLE_QUERY_GC_TIME = 600000;
export const PEOPLE_GOALS_STALE_TIME = 60000;
export const PEOPLE_GOALS_TIMEOUT_MS = 20000;
export const peopleAuthorizationKey = (user) =>
  user ? profileAuthorizationRevision(user, user.permissions) : null;
export const peopleQueryIdentity = (scope, user) => [
  scope?.accountId,
  scope?.id,
  scope?.generation,
  user?.id,
  peopleAuthorizationKey(user),
];
export const peopleQueryKey = (family, scope, user, from, to) => [
  family,
  ...peopleQueryIdentity(scope, user),
  ...(from && to ? [from, to] : []),
];
export const peopleQueryActive = (enabled, scope, user) =>
  !!enabled &&
  !!scope?.id &&
  scope.active === true &&
  !!user?.id &&
  user.active !== false &&
  scope.accountId === user.id;

// Retain ordinary navigation in this sector's in-memory QueryClient, but never
// retain an obsolete authority. The provider also clears on sector activation.
export function prunePeopleQueryCache(client, scope, user) {
  const identity = JSON.stringify(peopleQueryIdentity(scope, user));
  const families = new Set([
    "people-workspace",
    "people-goal-context",
    "people-lsm-source",
    "people-dashboard-sources",
    "people-resources",
  ]);
  const predicate = (query) =>
    families.has(query.queryKey[0]) &&
    JSON.stringify(
      query.queryKey.slice(
        query.queryKey[0] === "people-dashboard-sources" ? 2 : 1,
        query.queryKey[0] === "people-dashboard-sources" ? 7 : 6,
      ),
    ) !== identity;
  void client.cancelQueries({ predicate });
  client.removeQueries({ predicate });
}

export function peopleGoalQueryOptions({ from, to, scope, user, getUser }) {
  return {
    queryKey: peopleQueryKey("people-goal-context", scope, user, from, to),
    queryFn: ({ signal }) =>
      fetchPeopleGoals({ from, to, signal, user, getUser }),
    staleTime: PEOPLE_GOALS_STALE_TIME,
    gcTime: PEOPLE_QUERY_GC_TIME,
    retry: false,
  };
}

export async function fetchPeopleGoals({ from, to, signal, user, getUser }) {
  const captured = getWorkspaceContext();
  const authorization = peopleAuthorizationKey(user);
  const guard = () => {
    assertRequestContext(captured, signal);
    const currentUser = getUser ? getUser() : user;
    if (
      !peopleQueryActive(true, captured, currentUser) ||
      peopleAuthorizationKey(currentUser) !== authorization
    )
      throw workspaceError();
  };
  guard();
  // This cache has multiple consumers: one page unmounting must not cancel
  // another consumer's comparison. Give the shared request its own deadline,
  // including a transport that ignores abort, rather than borrowing a page's.
  const controller = new AbortController();
  let rejectCancelled;
  const cancelled = new Promise((_resolve, reject) => {
    rejectCancelled = reject;
  });
  const abort = (reason) => {
    controller.abort(reason);
    rejectCancelled(reason);
  };
  const abortFromQuery = () =>
    abort(new DOMException("A consulta foi cancelada.", "AbortError"));
  signal?.addEventListener("abort", abortFromQuery, { once: true });
  const timer = setTimeout(
    () =>
      abort(
        new DOMException(
          "A consulta de metas excedeu o prazo. Atualize para tentar novamente.",
          "TimeoutError",
        ),
      ),
    PEOPLE_GOALS_TIMEOUT_MS,
  );
  let result;
  try {
    result = await Promise.race([
      fetchGoalProgressContext(from, to, controller.signal),
      cancelled,
    ]);
    guard();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abortFromQuery);
  }
  if (!Array.isArray(result?.goals) || !Array.isArray(result?.calendar))
    throw new Error("Metas vigentes indisponíveis nesta consulta.");
  if (
    [...result.goals, ...result.calendar].some(
      (row) => row.sector_id && row.sector_id !== captured.id,
    )
  )
    throw workspaceError();
  return result;
}

const ARRAYS = [
  "employees",
  "employments",
  "employers",
  "calendars",
  "allocations",
  "schedules",
  "skills",
  "employee_skills",
  "vacation_periods",
  "vacations",
  "absences",
  "capacity_models",
  "scenarios",
];

function assertRequestContext(captured, signal) {
  const current = getWorkspaceContext();
  if (
    !captured?.id ||
    current?.id !== captured.id ||
    current?.generation !== captured.generation ||
    current?.accountId !== captured.accountId
  )
    throw workspaceError();
  if (signal?.aborted)
    throw new DOMException("A consulta foi cancelada.", "AbortError");
}

export function assertPeopleSnapshot(data, captured) {
  assertRequestContext(captured);
  if (
    !data ||
    data.sector_id !== captured.id ||
    !data.permissions ||
    !data.config ||
    data.complete === false
  ) {
    throw new Error(
      "Não foi possível confirmar a base completa de pessoas deste setor. Atualize a consulta.",
    );
  }
  for (const key of ARRAYS)
    if (!Array.isArray(data[key]))
      throw new Error(`Resposta incompleta do cadastro de pessoas: ${key}.`);
  return data;
}

export async function fetchPeopleWorkspace({
  from,
  to,
  signal,
  client = supabase,
  goals = true,
  capacity: includeCapacity = true,
  detail = true,
}) {
  const captured = getWorkspaceContext();
  if (!captured?.id)
    throw workspaceError(
      "Selecione um setor para consultar pessoas e capacidade.",
    );
  assertRequestContext(captured, signal);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  let timer;
  let data, error;
  try {
    const query = client.rpc(detail ? 'get_hr_workspace_v1' : 'get_people_control_workspace_v1', { p_from: from, p_to: to });
    const result = await Promise.race([
      query.abortSignal ? query.abortSignal(controller.signal) : query,
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('A consulta excedeu 20 segundos. Use Atualizar para tentar novamente.')); }, 20000); }),
    ]);
    ({ data, error } = result);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  assertRequestContext(captured, signal);
  if (error) throw error;
  assertPeopleSnapshot(data, captured);
  let goalContext = { goals: [], calendar: [] },
    goalError = goals ? null : "Metas não consultadas neste carregamento.";
  if (
    goals &&
    data.config.pilot_enabled &&
    data.permissions.view_capacity
  ) {
    try {
      goalContext = await fetchGoalProgressContext(from, to, signal);
    } catch (failure) {
      if (signal?.aborted) throw failure;
      goalError = "Metas vigentes indisponíveis nesta consulta.";
    }
  }
  assertRequestContext(captured, signal);
  assertPeopleSnapshot(data, captured);
  const capacity = includeCapacity
    ? buildPeopleCapacitySnapshot(
        { ...data, cells: captured.cells },
        { from, to, goalContext, goalError },
      )
    : undefined;
  return {
    ...data,
    from,
    to,
    cells: captured.cells,
    goalContext: goals ? goalContext : null,
    goalError,
    capacity,
    workspace_scope: {
      id: captured.id,
      generation: captured.generation,
      accountId: captured.accountId,
    },
  };
}

export async function executePeopleCommand({
  entity,
  operation = "save",
  payload,
  expectedRevision = null,
  requestId,
  sectorId,
  generation,
  client = supabase,
}) {
  const captured = getWorkspaceContext();
  if (
    !captured?.id ||
    captured.id !== sectorId ||
    captured.generation !== generation
  )
    throw workspaceError();
  if (operation === 'bulk_create') {
    const { savePeopleBulk } = await import('./peopleBulkService');
    return savePeopleBulk({ entity, records: payload.records, requestId, client });
  }
  if (operation === 'save_anyone') {
    const { saveAbsenceForAnyone } = await import('./peopleAbsenceAnyoneService');
    return saveAbsenceForAnyone({ person: payload.person, absence: payload.absence, requestId, client });
  }
  const { data, error } = await peopleCommandRequest(client, "hr_command_v1", {
    p_request_id: requestId,
    p_entity: entity,
    p_operation: operation,
    p_payload: payload,
    p_expected_revision: expectedRevision,
  });
  assertRequestContext(captured);
  if (error)
    throw Object.assign(new Error(peopleErrorMessage(error)), {
      code: error.code,
      cause: error,
    });
  if (!data) throw new Error("O servidor não confirmou o salvamento.");
  return data;
}

export function peopleErrorMessage(error) {
  const messages = {
    HR_PERSON_NAME_REQUIRED: 'Informe o nome da pessoa, com pelo menos 3 letras.',
    HR_PERSON_NUMBER_INVALID: 'A matrícula aceita só números, até 40 dígitos.',
    HR_PERSON_NUMBER_IN_USE: 'Essa matrícula já é de outra pessoa cadastrada no setor. Confira o número ou deixe em branco.',
    HR_PERSON_AMBIGUOUS: 'Há mais de um cadastro com esse nome. Escolha a pessoa na lista ou informe a matrícula.',
    HR_PERSON_INACTIVE: 'O cadastro dessa pessoa está inativo. Reative em Operadores para lançar.',
    HR_PERSON_EMPLOYER_REQUIRED: 'O setor tem mais de uma empresa cadastrada. Lance sem a matrícula ou cadastre a pessoa em Operadores.',
    HR_PERSON_REGISTERED_OUTSIDE_TEAM: 'Essa pessoa já está cadastrada no setor, fora da sua equipe. Peça a um administrador para lançar ou incluir na sua equipe.',
    HR_INVALID_BULK: 'Confira a seleção: até 100 colaboradores distintos, com todos os campos necessários.',
    HR_SUPERVISOR_ADMIN_REQUIRED: 'Somente administradores podem alterar os vínculos de supervisão e as importações gerais.',
    HR_SUPERVISOR_OUTSIDE_SECTOR: 'Selecione um gestor ativo com perfil ADM, gestor ou supervisor vinculado ao setor atual.',
    HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE: 'Este colaborador não está vinculado à sua supervisão neste setor. Atualize a equipe.',
    HR_PAYMENT_NOT_YET_CONFIRMED:
      "A data informada ainda é futura. Registre o pagamento somente depois de realizado.",
    HR_RETURN_NOT_YET_CONFIRMED:
      "O retorno informado ainda não ocorreu. Mantenha a previsão e confirme o retorno após sua realização.",
    HR_PERSON_OUTSIDE_CELL_SCOPE:
      "Esta pessoa não tem vínculo operacional com suas células neste período. Peça a conferência ao RH.",
    HR_RESOURCE_OUTSIDE_SECTOR:
      "O cadastro pertence a outro setor. Confira o setor selecionado e seus vínculos autorizados.",
    HR_CELL_OUTSIDE_SCOPE:
      "A célula não pertence às suas células autorizadas neste setor.",
    HR_MACHINE_OUTSIDE_SCOPE:
      "A máquina precisa pertencer à célula e ao setor selecionados.",
    HR_EMPLOYER_OUTSIDE_SECTOR:
      "Selecione um empregador cadastrado neste setor.",
    HR_CALENDAR_OUTSIDE_SECTOR:
      "Selecione um calendário cadastrado neste setor.",
    HR_SKILL_OUTSIDE_SECTOR:
      "Selecione uma competência cadastrada neste setor.",
    HR_OPERATOR_OUTSIDE_SECTOR:
      "O operador escolhido não está vinculado a este setor.",
    HR_PROFILE_OUTSIDE_SECTOR:
      "O usuário escolhido não está vinculado a este setor.",
    HR_EMPLOYMENT_MISMATCH:
      "O vínculo laboral precisa pertencer à pessoa escolhida.",
    HR_ALLOCATION_MISMATCH:
      "A alocação precisa corresponder à pessoa, vínculo, célula, turno e data informados. Confira a alocação escolhida para a jornada.",
    HR_PERIOD_MISMATCH:
      "O período aquisitivo precisa pertencer à pessoa e ao vínculo selecionados.",
    HR_CELL_IDENTITY_MISMATCH:
      "A célula mudou. Atualize os dados e selecione-a novamente.",
    HR_OUTSIDE_EMPLOYMENT_WINDOW:
      "O intervalo informado está fora da vigência do vínculo laboral.",
    HR_OUTSIDE_CONCESSION_WINDOW:
      "O gozo precisa respeitar a aquisição concluída e o prazo concessivo conferido pelo RH.",
    HR_SCHEDULE_CIVIL_DATE_MISMATCH:
      "A data da jornada deve coincidir com o início no fuso do empregador.",
    HR_BREAK_INTERVALS_REQUIRED:
      "Informe os horários exatos das pausas desta jornada.",
    HR_BREAK_DURATION_MISMATCH:
      "A soma dos intervalos de pausa não corresponde aos minutos informados.",
    HR_INVALID_BREAK_INTERVAL:
      "As pausas devem ficar dentro da jornada, com início anterior ao fim e sem sobreposição.",
    HR_DUPLICATE_CALENDAR_DATE:
      "Há uma data repetida no calendário. Confira as linhas antes de salvar.",
    HR_INVALID_CALENDAR:
      "Confira as datas e as indicações de trabalho, feriados e repousos no calendário.",
    HR_INVALID_TIMEZONE:
      "Selecione um fuso horário válido para o empregador e seu calendário.",
    HR_INVALID_TEAM_CURVE:
      "Confira os tamanhos de equipe e os coeficientes da curva de capacidade.",
    HR_CAPACITY_NOT_HOMOLOGATED:
      "A cobertura bloqueante exige um modelo calibrado e validado.",
    HR_RESOURCE_ALLOCATION_PENDING:
      "Confira a lotação vigente na máquina para avaliar sua cobertura.",
    HR_HOMOLOGATION_REQUIRES_RH:
      "A homologação exige responsabilidade e autorização específica de RH.",
    HR_RESTRICTED_ABSENCE_TYPE:
      "Este tipo de afastamento exige a autorização específica de RH.",
    HR_CANNOT_RETURN_CONSUMED_DAYS:
      "Dias de férias já gozados precisam ser preservados na conciliação do saldo.",
    HR_VACATION_CHANGE_REASON_REQUIRED:
      "Informe uma nova justificativa de 10 a 2.000 caracteres para corrigir as datas ou cancelar a concessão. Confira a comunicação ao empregado com o RH.",
    HR_OFFICIAL_PERIOD_LOCKED:
      "O vínculo e o período aquisitivo de férias já lançadas não podem ser trocados. A correção precisa preservar a conta de saldo original.",
    HR_INVALID_VACATION_TRANSITION:
      "Esta mudança de situação não é permitida. Confira a etapa atual da solicitação.",
    HR_TERMINAL_REQUEST:
      "Esta solicitação já foi encerrada. Confira o histórico antes de iniciar outra operação.",
    HR_IMPORT_DENIED:
      "A importação de pessoas exige autorização específica de RH.",
    HR_IMPORT_DEPENDENCY_PENDING:
      "Uma identidade ou vínculo anterior desta linha ainda precisa ser conferido.",
    HR_IMPORT_EXISTING_EMPLOYEE_REVIEW:
      "A pessoa já existe nesta origem. Confira o vínculo antes de repetir a importação.",
    HR_DUPLICATE_IMPORT_SOURCE_KEY:
      "Há identificadores de origem repetidos na seleção. Confira as linhas da prévia.",
    HR_IMPORT_ROW_INVALID:
      "A linha contém dados incompatíveis com este cadastro. Confira a prévia da importação.",
    HR_INVALID_IMPORT_ROW:
      "Confira a identidade, os campos e os vínculos desta linha na prévia.",
    HR_INVALID_IMPORT_BATCH:
      "Confira a origem, o hash e a seleção de até 500 linhas para este lote de importação.",
    HR_LINK_DENIED:
      "Vincular uma pessoa a outro setor exige autorização de RH e acesso aos dois setores.",
    HR_INVALID_DATE_RANGE:
      "Escolha um período válido, com data final posterior à inicial e limite de dois anos.",
    HR_INVALID_COMMAND:
      "A operação não pôde ser validada. Atualize a página antes de tentar novamente.",
    HR_INVALID_ENTITY:
      "Este cadastro não está disponível nesta versão. Atualize a página.",
    HR_INVALID_OPERATION:
      "Esta ação não está disponível para o cadastro selecionado.",
    HR_ACCESS_DENIED:
      "Sua conta não tem a autorização necessária para esta ação de pessoas.",
    HR_STALE_REVISION:
      "Este registro mudou em outro acesso. Atualize os dados antes de salvar.",
    HR_IDEMPOTENCY_CONFLICT:
      "A identificação desta operação já foi usada com outro conteúdo. Atualize a página.",
    HR_OVERLAP:
      "Há um intervalo conflitante para a mesma pessoa. Confira a escala e as ausências.",
    HR_OFFICIAL_APPROVALS_DISABLED:
      "Aprovações oficiais aguardam homologação de regras, calendário e saldos pelo RH.",
    HR_INCOMPLETE_BASE:
      "Complete e valide o vínculo, a escala, o calendário e o direito antes desta ação.",
    HR_COMMAND_DENIED:
      "Sua conta não tem autorização específica para alterar este cadastro.",
    HR_OFFICIAL_APPROVAL_NOT_HOMOLOGATED:
      "A aprovação exige regras, calendários e saldos homologados pelo RH.",
    HR_APPROVAL_PERMISSION_REQUIRED:
      "A concessão exige a permissão específica de aprovação de férias.",
    HR_PERSON_DOUBLE_BOOKED:
      "Esta jornada coincide com outra jornada da mesma pessoa. Confira os horários e os setores.",
    HR_PERSON_OVERALLOCATED:
      "Há vínculos de alocação sobrepostos para essa pessoa e turno. Confira as vigências em “Conferir alocações no período”.",
    HR_TIME_BANK_INVALID:
      "Confira as horas a abater do banco: elas não podem passar do tempo da ausência.",
    HR_DUPLICATE_ABSENCE:
      "Já existe uma ausência nesse intervalo. Confira ou edite o registro existente.",
    HR_VACATION_OVERLAP: "A pessoa já tem férias confirmadas neste intervalo.",
    HR_VACATION_ABSENCE_OVERLAP:
      "As férias coincidem com uma ausência confirmada. O RH precisa conferir o caso.",
    HR_BALANCE_CHANGED:
      "O saldo disponível não permite esta concessão. Atualize e confira as reservas e os dias consumidos.",
    HR_NOTICE_TOO_SHORT:
      "Confira a data do aviso: ela deve respeitar a antecedência aplicável à concessão.",
    HR_ABONO_INVALID:
      "Confira os dias e a data do pedido de abono para este período.",
    HR_INVALID_SPLIT:
      "O fracionamento não atende aos limites do perfil CLT configurado.",
    HR_SPLIT_CONSENT_REQUIRED:
      "O fracionamento exige o consentimento registrado da pessoa.",
    HR_VACATION_START_RESTRICTED:
      "A data de início conflita com trabalho, feriado ou repouso no calendário aplicável.",
    HR_CALENDAR_DATE_PENDING:
      "Faltam datas ou regras no calendário aplicável ao início do gozo.",
    HR_CONTRACT_OR_CALENDAR_PENDING:
      "Valide contrato, empregador, instrumento coletivo e calendário antes da concessão.",
    HR_REGIME_OR_ENTITLEMENT_PENDING:
      "O regime, a versão das regras ou o direito ainda aguardam conferência do RH.",
    HR_COVERAGE_CHANGED:
      "A equipe restante não atende à cobertura mínima configurada. Confira a programação.",
    HR_CRITICAL_SKILL_UNCOVERED:
      "Faltará uma competência crítica na equipe restante. Confira as habilitações.",
    HR_RETURN_CONFIRMATION_REQUIRED:
      "Informe o retorno real após o último dia de gozo para concluir as férias.",
    HR_HISTORICAL_REVIEW_REQUIRED:
      "Este fato histórico precisa ser importado e conciliado pelo RH.",
    HR_PAID_ABONO_LOCKED:
      "O abono já pago precisa ser preservado e reconciliado pelo RH.",
    HR_IDENTITY_LOCKED:
      "Este vínculo de identidade já está registrado. A correção exige conferência da identidade original.",
    HR_SCENARIO_INPUT_CHANGED:
      "A base mudou durante a simulação. Atualize e simule novamente.",
    HR_IMPORT_CONTENT_CONFLICT:
      "Este arquivo já foi importado com outra seleção. Confira o histórico antes de repetir.",
    HR_FORBIDDEN_FIELD:
      "O formulário contém um campo que não pertence a este cadastro. Atualize a página.",
    HR_PILOT_DISABLED:
      "O módulo está pausado neste setor. Um responsável precisa habilitá-lo em Configurações.",
  };
  return (
    messages[error?.message] ||
    error?.message ||
    "Não foi possível concluir a operação de pessoas."
  );
}
