import { decodeCsv } from "@/lib/csvText";
import {
  assertSafeImportFile,
  assertWorksheetBounds,
} from "@/lib/spreadsheetSecurity";
import {
  addCivilDays,
  civilDate,
  zonedDateTimeToInstant,
} from "@/lib/peopleCapacityDomain";

export const PEOPLE_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const PEOPLE_IMPORT_FIELDS = {
  employee: [
    ["corporate_id", "Identificador corporativo de RH", true],
    ["name", "Nome completo", true],
    ["source_sector", "Setor / departamento de origem"],
    ["source_cell", "Célula de origem"],
    ["source_shift", "Turno de origem"],
  ],
  employment: [
    ["corporate_id", "Identificador corporativo de RH", true],
    ["admission_date", "Admissão"],
    ["termination_date", "Desligamento"],
    ["regime", "Regime"],
    ["collective_agreement", "Instrumento coletivo"],
    ["source_sector", "Setor / departamento de origem"],
    ["source_cell", "Célula de origem"],
    ["source_shift", "Turno de origem"],
  ],
  vacation_period: [
    ["corporate_id", "Identificador corporativo de RH", true],
    ["acquisition_start", "Início aquisitivo", true],
    ["acquisition_end", "Fim aquisitivo", true],
    ["concession_end", "Fim concessivo"],
    ["entitlement_days", "Direito em dias"],
    ["source_sector", "Setor / departamento de origem"],
  ],
  vacation: [
    ["corporate_id", "Identificador corporativo de RH", true],
    ["start_date", "Primeiro dia de gozo", true],
    ["end_date", "Fim do gozo na fonte", true],
    ["period_id", "UUID do período existente"],
    ["source_status", "Situação na fonte"],
    ["notice_date", "Aviso"],
    ["payment_date", "Pagamento"],
    ["abono_days", "Dias de abono"],
    ["source_sector", "Setor / departamento de origem"],
  ],
  absence: [
    ["corporate_id", "Identificador corporativo de RH", true],
    ["type", "Tipo (Falta, Falta parcial, Afastamento)", true],
    ["starts_at", "Início com data e horário", true],
    ["ends_at", "Fim com data e horário"],
    ["expected_return_at", "Retorno previsto"],
    ["actual_return_at", "Retorno confirmado"],
    ["source_sector", "Setor / departamento de origem"],
  ],
};
const normalized = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const aliases = {
  corporate_id: [
    "corporateid",
    "matricularh",
    "identificadorrh",
    "idrh",
    "codigohr",
  ],
  name: ["nome", "name", "colaborador", "funcionario"],
  admission_date: ["admissao", "dataadmissao", "admissiondate"],
  termination_date: ["desligamento", "datadesligamento"],
  acquisition_start: [
    "inicioaquisitivo",
    "acquisitionstart",
    "aquisitivoinicio",
  ],
  acquisition_end: ["fimaquisitivo", "acquisitionend", "aquisitivofim"],
  concession_start: ["inicioconcessivo", "concessionstart"],
  concession_end: ["fimconcessivo", "vencimentoconcessivo", "concessionend"],
  entitlement_days: ["direito", "direitodias", "entitlementdays"],
  start_date: ["inicio", "datainicio", "startdate"],
  end_date: ["fim", "datafim", "enddate"],
  source_sector: ["setor", "departamento", "sector", "department"],
  source_cell: ["celula", "cell"],
  source_shift: ["turno", "shift"],
  type: ["tipo", "type"],
  starts_at: ["iniciohorario", "startsat"],
  ends_at: ["fimhorario", "endsat"],
  source_status: ["status", "situacao"],
  abono_days: ["abonodias", "abonodays"],
  notice_date: ["aviso", "notice_date"],
  payment_date: ["pagamento", "paymentdate"],
  expected_return_at: ["retornoprevisto", "expectedreturnat"],
  actual_return_at: ["retornoconfirmado", "actualreturnat"],
  period_id: ["periodid", "uuidperiodo"],
  regime: ["regime"],
  collective_agreement: ["instrumentocoletivo", "cct"],
};
export function suggestPeopleColumnMapping(headers, entity) {
  const mapping = {};
  for (const [key] of PEOPLE_IMPORT_FIELDS[entity] || []) {
    const index = headers.findIndex((header) =>
      (aliases[key] || []).includes(normalized(header)),
    );
    if (index >= 0) mapping[key] = String(index);
  }
  return mapping;
}
function tableFromRows(name, matrix, extra = {}) {
  if (!Array.isArray(matrix))
    throw new Error("A aba não contém uma tabela de linhas.");
  if (matrix.length > 50001)
    throw new Error(
      "A prévia admite até 50.000 linhas por aba. Divida o arquivo para conferir a importação.",
    );
  const [rawHeaders = [], ...rows] = matrix;
  if (rawHeaders.length > 256) throw new Error("A aba excede 256 colunas.");
  return {
    name,
    headers: rawHeaders.map(
      (value, index) => String(value ?? "").trim() || `Coluna ${index + 1}`,
    ),
    rows: rows.filter((row) =>
      row.some((value) => value !== null && String(value).trim() !== ""),
    ),
    ...extra,
  };
}
export function parsePeopleJsonSource(source) {
  if (!source || typeof source !== "object")
    throw new Error("O JSON precisa conter uma base de tabelas.");
  if (source.source === "LSM-Ferias" && source.tables) {
    const normalizedSheets = normalizeRenderedLsmTables(source);
    return {
      source: source.source,
      version: source.version,
      sheets: [
        ...normalizedSheets,
        ...Object.entries(source.tables).map(([name, table]) =>
          tableFromRows(name, [table.headers || [], ...(table.rows || [])], {
            formulaCells: table.formulaCells || [],
            date1904: false,
          }),
        ),
      ],
    };
  }
  const rows = Array.isArray(source) ? source : source.rows;
  if (!Array.isArray(rows) || !rows.length)
    throw new Error(
      "JSON sem linhas. Use o arquivo de prévia LSM ou uma lista de objetos.",
    );
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return {
    source: "JSON",
    sheets: [
      tableFromRows(
        "Registros",
        [headers, ...rows.map((row) => headers.map((key) => row[key] ?? ""))],
        { formulaCells: [], date1904: false },
      ),
    ],
  };
}
function renderedPerson(value) {
  const lines = String(value || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const identity = lines.find((line) =>
    /^Matr[ií]cula(?:\s+RH)?\b/i.test(line),
  );
  return {
    corporate_id:
      identity?.replace(/^Matr[ií]cula(?:\s+RH)?\s*[:#-]?\s*/i, "").trim() ||
      "",
    name: lines.filter((line) => line !== identity).join(" "),
  };
}
const renderedDates = (value) =>
  String(value || "").match(/\b\d{2}\/\d{2}\/\d{4}\b/g) || [];
const renderedDays = (value) => {
  const match = String(value || "").match(
    /(?:^|\s)(\d+(?:[,.]\d+)?)\s*dias?\b/i,
  );
  return match ? Number(match[1].replace(",", ".")) : null;
};
function renderedTableRows(table) {
  if (!table?.headers || !table?.rows) return [];
  return table.rows.map((row, index) => ({
    values: Object.fromEntries(
      table.headers.map((header, position) => [
        normalized(header),
        row[position],
      ]),
    ),
    raw: Object.fromEntries(
      table.headers
        .map((header, position) => [
          header || `coluna_${position}`,
          row[position],
        ])
        .filter(([header]) => !["acoes", ""].includes(normalized(header))),
    ),
    row: index + 2,
  }));
}
/** Only the known, visible LSM export is decomposed. Names never serve as keys. */
export function normalizeRenderedLsmTables(source) {
  if (source?.source !== "LSM-Ferias" || !source.tables?.colaboradores)
    return [];
  const people = renderedTableRows(source.tables.colaboradores);
  if (
    !people.some((row) =>
      /Matr[ií]cula(?:\s+RH)?\b/i.test(row.values.colaborador || ""),
    )
  )
    return [];
  const byId = new Map();
  const sourceFacts = [];
  const employeeRows = people.map(({ values, raw }) => {
    const person = renderedPerson(values.colaborador);
    const structure = String(values.estrutura || "").split("\n");
    const [cell = "", shift = ""] = (structure[1] || "")
      .split("·")
      .map((value) => value.trim());
    byId.set(person.corporate_id, {
      ...person,
      department: structure[0]?.trim() || "",
      cell,
      shift,
    });
    sourceFacts.push(raw);
    return [
      person.corporate_id,
      person.name,
      structure[0]?.trim() || "",
      cell,
      shift,
      renderedDates(values.admissao)[0] || "",
      renderedDays(values.direito),
    ];
  });
  const sheets = [
    {
      name: "Colaboradores · normalizados",
      headers: [
        "matriculaRh",
        "Nome",
        "Departamento",
        "Célula",
        "Turno",
        "Admissão",
        "Direito de referência",
      ],
      rows: employeeRows,
      formulaCells: [],
      sourceFacts,
    },
  ];
  sheets.push({
    name: "Vínculos · normalizados",
    headers: ["matriculaRh", "Admissão", "Departamento", "Célula", "Turno"],
    rows: employeeRows.map((row) => [row[0], row[5], row[2], row[3], row[4]]),
    formulaCells: [],
    sourceFacts,
  });
  const periods = renderedTableRows(source.tables.periodos_aquisitivos);
  if (periods.length)
    sheets.push({
      name: "Períodos · normalizados",
      headers: [
        "matriculaRh",
        "Início aquisitivo",
        "Fim aquisitivo",
        "Fim concessivo",
        "Direito",
        "Departamento",
        "Situação na fonte",
      ],
      rows: periods.map(({ values }) => {
        const person = renderedPerson(values.colaborador);
        const dates = renderedDates(values.periodoaquisitivo);
        return [
          person.corporate_id,
          dates[0] || "",
          dates[1] || "",
          dates[2] || "",
          renderedDays(values.direito),
          byId.get(person.corporate_id)?.department || "",
          values.situacao || "",
        ];
      }),
      formulaCells: [],
      sourceFacts: periods.map((item) => item.raw),
    });
  const combined = new Map();
  for (const tableName of ["ferias_aprovadas", "historico"])
    for (const item of renderedTableRows(source.tables[tableName])) {
      const person = renderedPerson(item.values.colaborador);
      const starts = renderedDates(item.values.saida)[0] || "";
      const returns = renderedDates(item.values.retorno)[0] || "";
      const count = renderedDays(item.values.dias);
      const period = renderedDates(item.values.periodoaquisitivo);
      const key = JSON.stringify([
        person.corporate_id,
        starts,
        returns,
        count,
        period,
      ]);
      const existing = combined.get(key);
      if (existing) {
        existing.sourceFacts.push({ table: tableName, ...item.raw });
        existing.duplicate = true;
      } else
        combined.set(key, {
          person,
          starts,
          returns,
          count,
          period,
          status: item.values.situacao || "",
          sourceFacts: [{ table: tableName, ...item.raw }],
          duplicate: false,
        });
    }
  if (combined.size)
    sheets.push({
      name: "Férias históricas · para conferência",
      headers: [
        "matriculaRh",
        "Primeiro dia efetivo",
        "Retorno na fonte",
        "Dias na fonte",
        "Situação",
        "Início aquisitivo",
        "Fim aquisitivo",
        "Departamento",
        "Origem duplicada",
      ],
      rows: [...combined.values()].map((item) => [
        item.person.corporate_id,
        item.starts,
        item.returns,
        item.count,
        item.status,
        ...item.period.slice(0, 2),
        byId.get(item.person.corporate_id)?.department || "",
        item.duplicate ? "Aprovadas e histórico apresentam o mesmo fato" : "",
      ]),
      formulaCells: [],
      sourceFacts: [...combined.values()].map((item) => item.sourceFacts),
    });
  const planning = renderedTableRows(source.tables.planejamento);
  if (planning.length)
    sheets.push({
      name: "Planejamento · para conferência",
      headers: [
        "matriculaRh",
        "Data efetiva atual",
        "Retorno na fonte",
        "Dias na fonte",
        "Melhor data sugerida",
        "Situação",
        "Início aquisitivo",
        "Fim aquisitivo",
        "Departamento",
      ],
      rows: planning.map(({ values }) => {
        const person = renderedPerson(values.colaborador);
        const dates = renderedDates(values.dataefetivaatual);
        const periods = renderedDates(values.periodo);
        return [
          person.corporate_id,
          dates[0] || "",
          dates[1] || "",
          renderedDays(values.dias),
          renderedDates(values.melhordatasugerida)[0] || "",
          values.decisao || "",
          periods[0] || "",
          periods[1] || "",
          byId.get(person.corporate_id)?.department || "",
        ];
      }),
      formulaCells: [],
      sourceFacts: planning.map((item) => item.raw),
    });
  return sheets;
}
export function buildRenderedLsmMigrationDraft(
  source,
  {
    employerId = "<EMPLOYER_UUID>",
    sectorId = "<SECTOR_UUID>",
    employerName = "",
    authorizedMapping = false,
  } = {},
) {
  const sheets = normalizeRenderedLsmTables(source);
  if (!sheets.length)
    throw new Error(
      "A exportação não possui o formato renderizado conhecido do LSM-Férias.",
    );
  const people = sheets.find((item) => item.name.startsWith("Colaboradores"));
  const periods = sheets.find((item) => item.name.startsWith("Períodos"));
  const rows = [];
  const issues = [];
  const byCorporate = new Map();
  for (const [index, row] of people.rows.entries()) {
    const [corporate_id, name, department, cell, shift, rawAdmission] = row;
    if (!corporate_id || byCorporate.has(corporate_id)) {
      issues.push({
        entity: "employee",
        row: index + 2,
        reason: "Identificador corporativo ausente ou duplicado.",
      });
      continue;
    }
    let admission_date = null;
    try {
      admission_date = peopleImportCivilDate(rawAdmission);
    } catch {
      issues.push({
        entity: "employment",
        corporate_id,
        reason: "Data de admissão da fonte requer conferência.",
      });
    }
    const employeeKey = `person/${corporate_id}`;
    const employmentKey = `employment/${corporate_id}/${admission_date || "pending"}`;
    byCorporate.set(corporate_id, {
      employeeKey,
      employmentKey,
      admission_date,
    });
    rows.push({
      source_key: employeeKey,
      source_row: index + 2,
      entity: "employee",
      payload: { corporate_id, employer_id: employerId, name, active: true },
      expected_revision: 0,
    });
    rows.push({
      source_key: employmentKey,
      source_row: index + 2,
      entity: "employment",
      employee_source_key: employeeKey,
      payload: {
        employer_id: employerId,
        admission_date,
        status: "pending",
        regime: "pending",
        validation_status: "pending",
      },
      expected_revision: 0,
    });
    if (/^(ADM|Almoxarifado)$/i.test(cell || department))
      issues.push({
        entity: "allocation",
        corporate_id,
        reason:
          "Somente RH: não criar alocação produtiva para ADM/Almoxarifado.",
      });
    else if (cell || shift)
      issues.push({
        entity: "allocation",
        corporate_id,
        reason:
          "Estrutura de origem preservada; alocação, turno e habilitação exigem mapeamento e vigência próprios.",
      });
  }
  for (const [index, row] of (periods?.rows || []).entries()) {
    const [corporate_id, rawStart, rawEnd, rawDeadline, entitlement_days] = row;
    const person = byCorporate.get(corporate_id);
    if (!person) {
      issues.push({
        entity: "vacation_period",
        row: index + 2,
        corporate_id,
        reason: "Não há identidade única correspondente no cadastro de origem.",
      });
      continue;
    }
    try {
      const acquisition_start = peopleImportCivilDate(rawStart);
      const acquisition_end = peopleImportCivilDate(rawEnd);
      const concession_end = peopleImportCivilDate(rawDeadline);
      if (!acquisition_start || !acquisition_end || !concession_end)
        throw new Error("Datas de aquisição/concessão ausentes na fonte.");
      if (person.admission_date && acquisition_start < person.admission_date)
        throw new Error(
          "Período anterior à admissão atual: conferir vínculo histórico antes de importar.",
        );
      rows.push({
        source_key: `period/${corporate_id}/${acquisition_start}`,
        source_row: index + 2,
        entity: "vacation_period",
        employment_source_key: person.employmentKey,
        payload: {
          acquisition_start,
          acquisition_end,
          concession_end,
          entitlement_days,
          validation_status: "pending",
        },
        expected_revision: 0,
      });
      if (acquisition_end.slice(5) === acquisition_start.slice(5))
        issues.push({
          entity: "vacation_period",
          corporate_id,
          acquisition_start,
          reason:
            "Fim aquisitivo da fonte coincide com aniversário: manter como fato pendente, sem correção jurídica automática.",
        });
    } catch (failure) {
      issues.push({
        entity: "vacation_period",
        row: index + 2,
        corporate_id,
        reason: failure.message,
      });
    }
  }
  const held = sheets.filter(
    (item) =>
      item.name.startsWith("Férias históricas") ||
      item.name.startsWith("Planejamento"),
  );
  return {
    source: "LSM-Ferias",
    source_version: source.version,
    sector_id: sectorId,
    employer_name: employerName,
    employer_id: employerId,
    authorized_mapping: authorizedMapping,
    importer_version: "leoflow-hr-v1",
    rows,
    held_tables: held,
    issues,
    counts: {
      employees: rows.filter((row) => row.entity === "employee").length,
      employments: rows.filter((row) => row.entity === "employment").length,
      vacation_periods: rows.filter((row) => row.entity === "vacation_period")
        .length,
      held_historical_facts:
        held.find((item) => item.name.startsWith("Férias históricas"))?.rows
          .length || 0,
      held_planning:
        held.find((item) => item.name.startsWith("Planejamento"))?.rows
          .length || 0,
    },
    confirmations_needed: [
      "Empregador UUID cadastrado e autorizado antes da aplicação.",
      "Convenção do retorno na fonte e término inclusivo do gozo.",
      "Homologação dos períodos, regras, saldos e calendários; nenhum crédito oficial criado automaticamente.",
      "Vigência de alocações produtivas e habilitações independentes das permissões existentes.",
    ],
  };
}
export async function readPeopleImportFile(file) {
  const extension = assertSafeImportFile(file, ["xlsx", "xlsm", "csv", "json"]);
  if (file.size > PEOPLE_IMPORT_MAX_BYTES)
    throw new Error("O arquivo excede o limite de 10 MB.");
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const file_hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  if (extension === "json")
    return {
      ...parsePeopleJsonSource(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      ),
      file_hash,
      filename: file.name,
    };
  const XLSX = await import("xlsx");
  const content =
    extension === "csv"
      ? decodeCsv(bytes)
      : bytes;
  // Macros and embedded VBA are not read or executed. Formula caches remain pending review.
  const book = XLSX.read(content, {
    type: extension === "csv" ? "string" : "array",
    raw: true,
    cellFormula: true,
    bookVBA: false,
    cellDates: false,
  });
  const sheets = book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    assertWorksheetBounds(sheet, XLSX.utils);
    const formulaCells = Object.entries(sheet)
      .filter(([address, cell]) => !address.startsWith("!") && cell?.f)
      .map(([address]) => address);
    return tableFromRows(
      name,
      XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true }),
      { formulaCells, date1904: Boolean(book.Workbook?.WBProps?.date1904) },
    );
  });
  return {
    source: extension.toUpperCase(),
    sheets,
    file_hash,
    filename: file.name,
  };
}
export function peopleImportCivilDate(value, { date1904 = false } = {}) {
  if (value == null || String(value).trim() === "") return null;
  let parsed = String(value).trim();
  if (typeof value === "number") {
    if (!Number.isInteger(value))
      throw new Error(
        "Uma data civil contém horário/fração; confira a origem.",
      );
    if (!date1904 && value === 60)
      throw new Error("A data fictícia 29/02/1900 do Excel não é válida.");
    const base = date1904 ? "1904-01-01" : "1899-12-31";
    parsed = addCivilDays(base, value - (!date1904 && value > 60 ? 1 : 0));
  } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(parsed))
    parsed = parsed.split("/").reverse().join("-");
  civilDate(parsed);
  return parsed;
}
function importedInstant(value) {
  if (value == null || String(value).trim() === "") return null;
  const text = String(value).trim();
  if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      text,
    )
  ) {
    const parsed = new Date(text);
    if (!Number.isFinite(parsed.getTime()))
      throw new Error("Data e horário inválidos.");
    return parsed.toISOString();
  }
  const local = text.match(
    /^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})[ T](\d{2}:\d{2}(?::\d{2})?)$/,
  );
  if (!local)
    throw new Error(
      "Informe data e horário explícitos para a ausência; não será presumida meia-noite.",
    );
  return zonedDateTimeToInstant({
    date: peopleImportCivilDate(local[1]),
    time: local[2],
    timeZone: "America/Sao_Paulo",
  });
}
function importedNumber(value) {
  if (value == null || String(value).trim() === "") return null;
  const parsed =
    typeof value === "number"
      ? value
      : Number(String(value).trim().replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0)
    throw new Error("Quantidade inválida; informe um número não negativo.");
  return parsed;
}
export function previewPeopleImport({
  sheet,
  entity,
  mapping,
  employerId,
  sectorId,
  sectorValue,
  sectorConfirmed = false,
  hrIdentifierConfirmed = false,
  formulaValuesConfirmed = false,
  endConvention,
  workspace = {},
}) {
  const fields = PEOPLE_IMPORT_FIELDS[entity];
  if (!fields) throw new Error("Entidade de importação não reconhecida.");
  const sourceValue = (row, key) =>
    mapping[key] === undefined ||
    mapping[key] === "" ||
    credentialHeaders.has(normalized(sheet.headers[Number(mapping[key])]))
      ? null
      : (row[Number(mapping[key])] ?? null);
  const seen = new Set();
  const mappingErrors = [];
  if (!employerId)
    mappingErrors.push(
      "Escolha explicitamente o empregador / estabelecimento da importação.",
    );
  if (!sectorId || !sectorConfirmed)
    mappingErrors.push("Confirme explicitamente o setor de destino.");
  if (!hrIdentifierConfirmed)
    mappingErrors.push(
      "Confirme que o identificador é de RH e não uma credencial operacional.",
    );
  const credentialHeaders = new Set([
    "registration",
    "password",
    "senha",
    "matriculasenha",
    "pin",
    "passwordhash",
    "hashsenha",
  ]);
  for (const column of Object.values(mapping))
    if (
      column !== "" &&
      column !== undefined &&
      credentialHeaders.has(normalized(sheet.headers[Number(column)]))
    )
      mappingErrors.push(
        "Uma coluna de credencial operacional não pode ser mapeada para o cadastro de RH.",
      );
  if (sheet.formulaCells?.length && !formulaValuesConfirmed)
    mappingErrors.push(
      "Confira os valores derivados de fórmulas antes de prosseguir.",
    );
  if (
    entity === "vacation" &&
    !["inclusive", "exclusive"].includes(endConvention)
  )
    mappingErrors.push("Escolha a convenção de fim de férias da fonte.");
  for (const [key, label, required] of fields)
    if (required && (mapping[key] === undefined || mapping[key] === ""))
      mappingErrors.push(`Mapeie a coluna ${label}.`);
  const rows = sheet.rows.map((sourceRow, index) => {
    const errors = [...mappingErrors];
    const warnings = [];
    const corporateId = String(
      sourceValue(sourceRow, "corporate_id") ?? "",
    ).trim();
    const payload = {};
    if (!corporateId) errors.push("Identificador corporativo de RH ausente.");
    if (
      mapping.source_sector !== undefined &&
      mapping.source_sector !== "" &&
      sectorValue !== "__ALL_CONFIRMED__" &&
      String(sourceValue(sourceRow, "source_sector") ?? "").trim() !==
        sectorValue
    )
      errors.push(
        "O setor da linha não corresponde ao mapeamento explícito escolhido.",
      );
    try {
      for (const [key] of fields) {
        if (key.startsWith("source_") || key === "corporate_id") continue;
        const value = sourceValue(sourceRow, key);
        if (
          [
            "admission_date",
            "termination_date",
            "acquisition_start",
            "acquisition_end",
            "concession_end",
            "start_date",
            "end_date",
            "notice_date",
            "payment_date",
          ].includes(key)
        )
          payload[key] = peopleImportCivilDate(value, sheet);
        else if (["entitlement_days", "abono_days"].includes(key))
          payload[key] = importedNumber(value);
        else if (
          [
            "starts_at",
            "ends_at",
            "expected_return_at",
            "actual_return_at",
          ].includes(key)
        )
          payload[key] = importedInstant(value);
        else
          payload[key] =
            value == null || String(value).trim() === ""
              ? null
              : String(value).trim();
      }
      if (entity === "employee") {
        if (!payload.name) errors.push("Nome completo ausente.");
        payload.corporate_id = corporateId;
        payload.employer_id = employerId;
        payload.active = true;
      } else {
        const candidateEmployees = (workspace.employees || []).filter(
          (person) => person.corporate_id === corporateId,
        );
        const contracts = (workspace.employments || []).filter(
          (contract) =>
            candidateEmployees.some(
              (person) => person.id === contract.employee_id,
            ) &&
            contract.employer_id === employerId &&
            contract.status === "active",
        );
        if (entity === "employment") {
          if (candidateEmployees.length !== 1)
            errors.push(
              "Identidade única não localizada; importe ou confira o colaborador primeiro.",
            );
          else payload.employee_id = candidateEmployees[0].id;
          payload.employer_id = employerId;
          payload.validation_status = "pending";
          payload.status = "pending";
        } else {
          if (contracts.length !== 1)
            errors.push(
              "Vínculo ativo único não localizado para este identificador e empregador.",
            );
          else payload.employment_id = contracts[0].id;
        }
      }
      if (entity === "vacation_period") {
        payload.validation_status = "pending";
        if (
          !payload.acquisition_start ||
          !payload.acquisition_end ||
          payload.acquisition_end < payload.acquisition_start
        )
          errors.push("Intervalo aquisitivo ausente ou inválido.");
        if (payload.entitlement_days === null)
          warnings.push(
            "Direito desconhecido; nenhum saldo de 30 dias será criado.",
          );
      }
      if (entity === "vacation") {
        if (payload.end_date && endConvention === "exclusive")
          payload.end_date = addCivilDays(payload.end_date, -1);
        if (
          !payload.start_date ||
          !payload.end_date ||
          payload.end_date < payload.start_date
        )
          errors.push("Intervalo de gozo ausente ou inválido.");
        payload.status = "draft";
        payload.historical_status =
          String(sourceValue(sourceRow, "source_status") || "").trim() || null;
        payload.historical_fact = Boolean(payload.historical_status);
        payload.compliance_status = "pending";
        payload.abono_days ??= 0;
        payload.consent_split = false;
        warnings.push(
          `Situação histórica: ${sourceValue(sourceRow, "source_status") || "não informada"}. Será importada como rascunho pendente de validação, sem reserva de saldo.`,
        );
        if (!payload.period_id)
          errors.push(
            "Vincule um período aquisitivo existente antes de importar as férias.",
          );
      }
      if (entity === "absence") {
        const types = {
          falta: "falta",
          faltaparcial: "falta_parcial",
          afastamento: "afastamento",
          full: "falta",
          partial: "falta_parcial",
          leave: "afastamento",
        };
        payload.type = types[normalized(payload.type)];
        if (!payload.type) errors.push("Tipo de ausência não reconhecido.");
        if (!payload.starts_at) errors.push("Início da ausência ausente.");
        if (payload.type !== "afastamento" && !payload.ends_at)
          errors.push("Falta ou falta parcial exige um fim explícito.");
        if (
          payload.ends_at &&
          payload.starts_at &&
          payload.ends_at <= payload.starts_at
        )
          errors.push("Fim da ausência anterior ou igual ao início.");
        payload.status = "confirmed";
        warnings.push(
          "Ausência importada exige conferência responsável; nenhuma informação médica é copiada.",
        );
      }
      if (entity !== "employee" && entity !== "employment")
        warnings.push(
          "A importação não homologa regras legais, calendário nem saldo.",
        );
    } catch (failure) {
      errors.push(failure.message);
    }
    const signature = JSON.stringify([
      employerId,
      corporateId,
      entity,
      payload.acquisition_start ||
        payload.start_date ||
        payload.starts_at ||
        "",
    ]);
    if (seen.has(signature))
      errors.push(
        "Linha duplicada nesta prévia para a mesma identidade e período.",
      );
    seen.add(signature);
    const existing =
      entity === "employee"
        ? (workspace.employees || []).filter(
            (person) => person.corporate_id === corporateId,
          )
        : [];
    if (existing.length)
      errors.push(
        "Identificador já cadastrado: use a edição da identidade existente para evitar duplicidade.",
      );
    return {
      id: `source-${index + 2}`,
      source_row: index + 2,
      source_key: JSON.stringify([sheet.name, entity, index + 2]),
      source_facts: sheet.sourceFacts?.[index] || null,
      corporate_id: corporateId,
      entity,
      payload,
      preview_days:
        entity === "vacation" && payload.start_date && payload.end_date
          ? civilDate(payload.end_date).dayNumber -
            civilDate(payload.start_date).dayNumber +
            1
          : null,
      errors,
      warnings,
      selected: errors.length === 0,
      status: errors.length ? "blocked" : "pending",
    };
  });
  return {
    entity,
    employer_id: employerId,
    sector_id: sectorId,
    source: { sheet: sheet.name, end_convention: endConvention || null },
    rows,
    valid_count: rows.filter((row) => !row.errors.length).length,
    blocked_count: rows.filter((row) => row.errors.length).length,
    mapping_errors: mappingErrors,
  };
}
