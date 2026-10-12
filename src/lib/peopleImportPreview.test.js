import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { webcrypto } from "node:crypto";
import {
  PEOPLE_IMPORT_MAX_BYTES,
  parsePeopleJsonSource,
  readPeopleImportFile,
  previewPeopleImport,
  suggestPeopleColumnMapping,
  peopleImportCivilDate,
  normalizeRenderedLsmTables,
  buildRenderedLsmMigrationDraft,
} from "./peopleImportPreview";
const sheet = (headers, rows, extra = {}) => ({
  name: "Colaboradores",
  headers,
  rows,
  formulaCells: [],
  ...extra,
});
const options = (table, extra = {}) => ({
  sheet: table,
  entity: "employee",
  mapping: { corporate_id: "0", name: "1" },
  employerId: "employer",
  sectorId: "lsm",
  sectorConfirmed: true,
  hrIdentifierConfirmed: true,
  ...extra,
});
describe("controlled people import preview", () => {
  it("reads a rendered LSM JSON table without matching free names to identities", () => {
    const source = parsePeopleJsonSource({
      source: "LSM-Ferias",
      version: 6,
      tables: {
        colaboradores: {
          headers: ["matriculaRh", "Nome"],
          rows: [["0001", "Ana"]],
        },
      },
    });
    expect(source.source).toBe("LSM-Ferias");
    expect(
      suggestPeopleColumnMapping(source.sheets[0].headers, "employee"),
    ).toEqual({ corporate_id: "0", name: "1" });
    const preview = previewPeopleImport(options(source.sheets[0]));
    expect(preview.rows[0].payload).toMatchObject({
      corporate_id: "0001",
      name: "Ana",
    });
    expect(preview.valid_count).toBe(1);
  });
  it("blocks unconfirmed sector/employer/HR identity and refuses an operational registration column", () => {
    const table = sheet(["registration", "Nome"], [["senha-1234", "Ana"]]);
    expect(
      suggestPeopleColumnMapping(table.headers, "employee"),
    ).not.toHaveProperty("corporate_id");
    const preview = previewPeopleImport(options(table));
    expect(preview.rows[0].errors.join(" ")).toContain(
      "credencial operacional",
    );
    expect(preview.valid_count).toBe(0);
    expect(JSON.stringify(preview)).not.toContain("senha-1234");
    const missing = previewPeopleImport(
      options(sheet(["ID RH", "Nome"], [["1", "Ana"]]), {
        employerId: "",
        sectorConfirmed: false,
        hrIdentifierConfirmed: false,
      }),
    );
    expect(missing.mapping_errors).toHaveLength(3);
  });
  it("blocks duplicate corporate identifiers and preexisting records instead of merging by name", () => {
    const table = sheet(
      ["ID RH", "Nome"],
      [
        ["1", "Ana"],
        ["1", "Outro nome"],
        ["2", "Ana"],
      ],
    );
    const preview = previewPeopleImport(
      options(table, {
        workspace: {
          employees: [
            { id: "existing", corporate_id: "2", name: "Pessoa diferente" },
          ],
        },
      }),
    );
    expect(preview.valid_count).toBe(1);
    expect(preview.rows[1].errors.join(" ")).toContain("duplicada");
    expect(preview.rows[2].errors.join(" ")).toContain("já cadastrado");
    expect(preview.rows[0].payload.operator_id).toBeUndefined();
  });
  it("requires explicit formula review and preserves zero/unknown entitlements", () => {
    const table = sheet(
      ["ID RH", "Início", "Fim", "Direito"],
      [
        ["1", "2025-01-01", "2025-12-31", 0],
        ["2", "2025-01-01", "2025-12-31", ""],
      ],
      { formulaCells: ["D2"] },
    );
    const workspace = {
      employees: [
        { id: "a", corporate_id: "1" },
        { id: "b", corporate_id: "2" },
      ],
      employments: [
        {
          id: "ca",
          employee_id: "a",
          employer_id: "employer",
          status: "active",
        },
        {
          id: "cb",
          employee_id: "b",
          employer_id: "employer",
          status: "active",
        },
      ],
    };
    const args = options(table, {
      entity: "vacation_period",
      mapping: {
        corporate_id: "0",
        acquisition_start: "1",
        acquisition_end: "2",
        entitlement_days: "3",
      },
      workspace,
    });
    expect(previewPeopleImport(args).valid_count).toBe(0);
    const reviewed = previewPeopleImport({
      ...args,
      formulaValuesConfirmed: true,
    });
    expect(reviewed.rows[0].payload.entitlement_days).toBe(0);
    expect(reviewed.rows[1].payload.entitlement_days).toBeNull();
    expect(reviewed.rows[1].warnings.join(" ")).toContain(
      "nenhum saldo de 30 dias",
    );
    expect(reviewed.rows[0].payload.validation_status).toBe("pending");
  });
  it("makes the vacation end convention explicit and imports historical approvals as drafts", () => {
    const table = sheet(
      ["ID RH", "Início", "Fim", "Período", "Situação"],
      [["1", "2026-10-01", "2026-10-13", "period", "aprovada"]],
    );
    const workspace = {
      employees: [{ id: "a", corporate_id: "1" }],
      employments: [
        {
          id: "ca",
          employee_id: "a",
          employer_id: "employer",
          status: "active",
        },
      ],
    };
    const args = options(table, {
      entity: "vacation",
      mapping: {
        corporate_id: "0",
        start_date: "1",
        end_date: "2",
        period_id: "3",
        source_status: "4",
      },
      workspace,
    });
    expect(previewPeopleImport(args).valid_count).toBe(0);
    const preview = previewPeopleImport({
      ...args,
      endConvention: "exclusive",
    });
    expect(preview.rows[0].payload).toMatchObject({
      end_date: "2026-10-12",
      status: "draft",
      consent_split: false,
    });
    expect(preview.rows[0].preview_days).toBe(12);
    expect(preview.rows[0].payload.days).toBeUndefined();
    expect(preview.rows[0].warnings.join(" ")).toContain(
      "sem reserva de saldo",
    );
  });
  it("blocks mixed source departments without automatically selecting LSM/CS", () => {
    const table = sheet(
      ["ID RH", "Nome", "Departamento"],
      [
        ["1", "Ana", "Depto 1"],
        ["2", "Bruno", "Depto 2"],
      ],
    );
    const preview = previewPeopleImport(
      options(table, {
        mapping: { corporate_id: "0", name: "1", source_sector: "2" },
        sectorValue: "Depto 1",
      }),
    );
    expect(preview.valid_count).toBe(1);
    expect(preview.rows[1].errors.join(" ")).toContain("mapeamento explícito");
  });
  it("rejects oversize input before allocating a reader and lazily reads a safe XLSX", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const arrayBuffer = vi.fn();
    await expect(
      readPeopleImportFile({
        name: "base.xlsm",
        size: PEOPLE_IMPORT_MAX_BYTES + 1,
        arrayBuffer,
      }),
    ).rejects.toThrow("10 MB");
    expect(arrayBuffer).not.toHaveBeenCalled();
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ["matriculaRh", "Nome"],
        ["01", "Ana"],
      ]),
      "Pessoas",
    );
    const bytes = XLSX.write(book, { bookType: "xlsx", type: "array" });
    const source = await readPeopleImportFile({
      name: "base.xlsx",
      size: bytes.byteLength,
      arrayBuffer: async () => bytes,
    });
    expect(source.sheets[0].rows).toEqual([["01", "Ana"]]);
    expect(source.file_hash).toMatch(/^[a-f0-9]{64}$/);
    vi.unstubAllGlobals();
  });
  it("validates Excel date systems and refuses the invented 1900 leap day", () => {
    expect(peopleImportCivilDate(1)).toBe("1900-01-01");
    expect(peopleImportCivilDate(61)).toBe("1900-03-01");
    expect(peopleImportCivilDate(0, { date1904: true })).toBe("1904-01-01");
    expect(() => peopleImportCivilDate(60)).toThrow();
    expect(() => peopleImportCivilDate("31/02/2026")).toThrow();
  });
  it("normalizes known visible LSM composites, keeps suggested dates separate and preserves pending original facts", () => {
    const source = {
      source: "LSM-Ferias",
      version: 6,
      tables: {
        colaboradores: {
          headers: ["Colaborador", "Estrutura", "Admissão", "Direito"],
          rows: [
            [
              "Ana Teste\nMatrícula 0001",
              "Operação\nCorte · Turno 1",
              "16/12/2024",
              "0 dias",
            ],
          ],
        },
        periodos_aquisitivos: {
          headers: ["COLABORADOR", "PERÍODO AQUISITIVO", "DIREITO", "SITUAÇÃO"],
          rows: [
            [
              "Ana Teste\nMatrícula 0001",
              "16/12/2024 a 16/12/2025\nPrazo 16/12/2026",
              "0 dias",
              "PENDENTE",
            ],
          ],
        },
        planejamento: {
          headers: [
            "COLABORADOR",
            "DATA EFETIVA ATUAL",
            "MELHOR DATA SUGERIDA",
            "DIAS",
            "DECISÃO",
            "PERÍODO",
          ],
          rows: [
            [
              "Ana Teste\nMatrícula 0001",
              "01/10/2026\nRetorno 13/10/2026",
              "10/08/2026",
              "12 dias",
              "APROVADA",
              "16/12/2024 a 16/12/2025",
            ],
          ],
        },
        ferias_aprovadas: {
          headers: [
            "COLABORADOR",
            "SAÍDA",
            "RETORNO",
            "DIAS",
            "SITUAÇÃO",
            "PERÍODO AQUISITIVO",
          ],
          rows: [
            [
              "Ana Teste\nMatrícula 0001",
              "01/10/2026",
              "13/10/2026",
              "12 dias",
              "Concluída",
              "16/12/2024 a 16/12/2025",
            ],
          ],
        },
        historico: {
          headers: [
            "COLABORADOR",
            "SAÍDA",
            "RETORNO",
            "DIAS",
            "SITUAÇÃO",
            "PERÍODO AQUISITIVO",
          ],
          rows: [
            [
              "Ana Teste\nMatrícula 0001",
              "01/10/2026",
              "13/10/2026",
              "12 dias",
              "Concluída",
              "16/12/2024 a 16/12/2025",
            ],
          ],
        },
      },
    };
    const sheets = normalizeRenderedLsmTables(source);
    expect(sheets[0].rows[0]).toEqual([
      "0001",
      "Ana Teste",
      "Operação",
      "Corte",
      "Turno 1",
      "16/12/2024",
      0,
    ]);
    const planning = sheets.find((item) =>
      item.name.startsWith("Planejamento"),
    );
    expect(planning.rows[0][1]).toBe("01/10/2026");
    expect(planning.rows[0][4]).toBe("10/08/2026");
    const draft = buildRenderedLsmMigrationDraft(source, {
      employerId: "employer",
      sectorId: "lsm",
      employerName: "Empresa de teste",
      authorizedMapping: true,
    });
    expect(draft.counts).toMatchObject({
      employees: 1,
      employments: 1,
      vacation_periods: 1,
      held_historical_facts: 1,
      held_planning: 1,
    });
    expect(
      draft.rows.find((row) => row.entity === "vacation_period").payload,
    ).toMatchObject({
      acquisition_end: "2025-12-16",
      entitlement_days: 0,
      validation_status: "pending",
    });
    expect(draft.rows.some((row) => row.entity === "vacation")).toBe(false);
    expect(
      draft.issues.some((item) => item.reason.includes("aniversário")),
    ).toBe(true);
  });
});
