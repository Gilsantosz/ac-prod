import { useMemo, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  CheckSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  PEOPLE_IMPORT_FIELDS,
  previewPeopleImport,
  readPeopleImportFile,
  suggestPeopleColumnMapping,
} from "@/lib/peopleImportPreview";
import { Notice, PeopleTable, PeopleStatus } from "./PeopleShared";

const entities = [
  ["employee", "Colaboradores"],
  ["employment", "Vínculos laborais"],
  ["vacation_period", "Períodos aquisitivos"],
  ["vacation", "Férias planejadas"],
  ["absence", "Ausências"],
];
export default function PeopleImportDialog({
  workspace,
  onClose,
  initialSource = null,
}) {
  const [source, setSource] = useState(initialSource);
  const [filename, setFilename] = useState(
    initialSource?.filename || "base-lsm-ferias.json",
  );
  const [sheetIndex, setSheetIndex] = useState(0);
  const [entity, setEntity] = useState("employee");
  const [mapping, setMapping] = useState(() =>
    initialSource?.sheets?.[0]
      ? suggestPeopleColumnMapping(initialSource.sheets[0].headers, "employee")
      : {},
  );
  const [employerId, setEmployerId] = useState("");
  const [sectorValue, setSectorValue] = useState("");
  const [endConvention, setEndConvention] = useState("");
  const [confirmedSector, setConfirmedSector] = useState(false);
  const [confirmedIdentifier, setConfirmedIdentifier] = useState(false);
  const [confirmedFormulas, setConfirmedFormulas] = useState(false);
  const [confirmedPreview, setConfirmedPreview] = useState(false);
  const [excluded, setExcluded] = useState(new Set());
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const sheet = source?.sheets?.[sheetIndex];
  const scope = getWorkspaceContext();
  const preview = useMemo(
    () =>
      sheet
        ? previewPeopleImport({
            sheet,
            entity,
            mapping,
            employerId,
            sectorId: scope?.id,
            sectorValue,
            sectorConfirmed: confirmedSector,
            hrIdentifierConfirmed: confirmedIdentifier,
            formulaValuesConfirmed: confirmedFormulas,
            endConvention,
            workspace: workspace.data,
          })
        : null,
    [
      sheet,
      entity,
      mapping,
      employerId,
      scope?.id,
      sectorValue,
      confirmedSector,
      confirmedIdentifier,
      confirmedFormulas,
      endConvention,
      workspace.data,
    ],
  );
  const selectedRows =
    preview?.rows.filter(
      (row) => !row.errors.length && !excluded.has(row.id),
    ) || [];
  const busy = loading || importing || workspace.isSaving;
  const changeMapping = (nextEntity, index) => {
    setEntity(nextEntity);
    setSheetIndex(index);
    setMapping(
      suggestPeopleColumnMapping(source.sheets[index].headers, nextEntity),
    );
    setExcluded(new Set());
    setResult(null);
    setConfirmedPreview(false);
  };
  async function readFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setError("");
    setResult(null);
    setConfirmedPreview(false);
    try {
      const parsed = await readPeopleImportFile(file);
      setSource(parsed);
      setFilename(file.name);
      setSheetIndex(0);
      setMapping(
        suggestPeopleColumnMapping(parsed.sheets[0]?.headers || [], entity),
      );
      setExcluded(new Set());
    } catch (failure) {
      setError(failure.message || "Não foi possível ler a fonte.");
      setSource(null);
    } finally {
      setLoading(false);
    }
  }
  function downloadPreview() {
    const body = {
      ...preview,
      filename,
      source_kind: source.source,
      rows: preview.rows.map((row) => ({
        ...row,
        selected: !row.errors.length && !excluded.has(row.id),
      })),
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `previa-rh-${entity}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importSelected() {
    setImporting(true);
    setError("");
    try {
      if (!/^[a-f0-9]{64}$/i.test(source.file_hash || ""))
        throw new Error(
          "A origem precisa de um hash SHA256 confirmado. Escolha o arquivo da base para preparar a importação.",
        );
      if (selectedRows.length > 500)
        throw new Error(
          "Selecione até 500 linhas neste lote. A prévia não trunca registros.",
        );
      const selectionDigest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(
          selectedRows.map((row) => row.source_key).join("\n"),
        ),
      );
      const selectionHash = [...new Uint8Array(selectionDigest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      const saved = await workspace.command({
        entity: "import_batch",
        operation: "apply",
        payload: {
          file_hash: source.file_hash,
          source: `${filename}#sheet=${encodeURIComponent(sheet.name)}&entity=${entity}&department=${encodeURIComponent(sectorValue || "confirmed-sector")}&selection=${selectionHash}`,
          importer_version: "leoflow-hr-v1",
          mapping: {
            employer_id: employerId,
            columns: mapping,
            sector_value: sectorValue,
            sector_confirmed: confirmedSector,
            hr_identifier_confirmed: confirmedIdentifier,
            formula_values_confirmed: confirmedFormulas,
            original_facts: Object.fromEntries(
              selectedRows
                .filter((row) => row.source_facts)
                .map((row) => [row.source_key, row.source_facts]),
            ),
            filename,
            sheet: sheet.name,
            entity,
            end_convention: endConvention || null,
            source_kind: source.source,
          },
          rows: selectedRows.map((row) => ({
            source_key: row.source_key,
            entity: row.entity,
            payload: row.payload,
            expected_revision: 0,
          })),
        },
      });
      setResult(saved);
      setConfirmedPreview(false);
      await workspace.refetch();
    } catch (failure) {
      setError(
        failure.message ||
          "A importação não foi confirmada. A prévia permanece disponível.",
      );
    } finally {
      setImporting(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="people-dialog sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="size-5 text-blue-600" />
            Migrar base de pessoas
          </DialogTitle>
          <DialogDescription>
            Prévia e conferência antes de gravar. Arquivos XLSX, XLSM, CSV ou
            JSON, até 10 MB. A fonte permanece preservada.
          </DialogDescription>
        </DialogHeader>
        <Notice
          warning
          title="Identidade e sigilo"
          text="O vínculo é por identificador corporativo de RH e empregador escolhido. Nome não é chave. Nunca mapeie senhas, registration de acesso, diagnóstico ou documento médico. Macros não são executadas."
        />
        <div className="space-y-2">
          <Label htmlFor="people-source-file">Arquivo da base atual</Label>
          <input
            id="people-source-file"
            className="w-full rounded-xl border border-input p-3 text-sm"
            type="file"
            accept=".xlsx,.xlsm,.csv,.json"
            disabled={busy}
            onChange={readFile}
          />
          {loading && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" />
              Lendo a fonte local...
            </p>
          )}
        </div>
        {source && (
          <>
            <div className="people-form-grid">
              <div className="space-y-1.5">
                <Label htmlFor="people-import-sheet">
                  Aba / tabela de origem
                </Label>
                <select
                  id="people-import-sheet"
                  className="people-field"
                  disabled={busy}
                  value={sheetIndex}
                  onChange={(event) =>
                    changeMapping(entity, Number(event.target.value))
                  }
                >
                  {source.sheets.map((item, index) => (
                    <option key={item.name} value={index}>
                      {item.name} · {item.rows.length} linhas
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="people-import-entity">
                  Cadastro de destino
                </Label>
                <select
                  id="people-import-entity"
                  className="people-field"
                  disabled={busy}
                  value={entity}
                  onChange={(event) =>
                    changeMapping(event.target.value, sheetIndex)
                  }
                >
                  {entities.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="people-import-employer">
                  Empregador / estabelecimento *
                </Label>
                <select
                  id="people-import-employer"
                  className="people-field"
                  disabled={busy}
                  value={employerId}
                  onChange={(event) => {
                    setEmployerId(event.target.value);
                    setConfirmedPreview(false);
                  }}
                >
                  <option value="">Selecione explicitamente</option>
                  {(workspace.data?.employers || []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {!workspace.data?.employers?.length && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Cadastre o empregador para habilitar a migração; nenhuma
                    empresa será presumida.
                  </p>
                )}
              </div>
              {entity === "vacation" && (
                <div className="space-y-1.5">
                  <Label htmlFor="people-import-end">
                    Convenção do fim na fonte *
                  </Label>
                  <select
                    id="people-import-end"
                    className="people-field"
                    disabled={busy}
                    value={endConvention}
                    onChange={(event) => {
                      setEndConvention(event.target.value);
                      setConfirmedPreview(false);
                    }}
                  >
                    <option value="">Confira a fonte e escolha</option>
                    <option value="inclusive">
                      Último dia de gozo, inclusivo
                    </option>
                    <option value="exclusive">
                      Fim exclusivo (primeiro dia fora do gozo)
                    </option>
                  </select>
                </div>
              )}
            </div>
            <section className="space-y-3 rounded-xl border border-border p-4">
              <h2 className="text-sm font-bold">Correspondência das colunas</h2>
              <p className="text-xs text-muted-foreground">
                Confira cada correspondência sugerida. Campos sem coluna
                permanecem pendentes.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {PEOPLE_IMPORT_FIELDS[entity].map(([key, label, required]) => (
                  <div key={key} className="space-y-1">
                    <Label htmlFor={`people-map-${key}`} className="text-xs">
                      {label}
                      {required ? " *" : ""}
                    </Label>
                    <select
                      id={`people-map-${key}`}
                      className="people-field"
                      disabled={busy}
                      value={mapping[key] ?? ""}
                      onChange={(event) => {
                        setMapping((previous) => ({
                          ...previous,
                          [key]: event.target.value,
                        }));
                        setConfirmedPreview(false);
                      }}
                    >
                      <option value="">Não informado / pendente</option>
                      {sheet.headers.map((header, index) => (
                        <option key={index} value={index}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              {mapping.source_sector !== undefined &&
                mapping.source_sector !== "" && (
                  <div className="space-y-1">
                    <Label htmlFor="people-source-sector">
                      Valor de origem correspondente ao setor {scope?.name} *
                    </Label>
                    <select
                      id="people-source-sector"
                      className="people-field"
                      value={sectorValue}
                      disabled={busy}
                      onChange={(event) => {
                        setSectorValue(event.target.value);
                        setConfirmedPreview(false);
                      }}
                    >
                      <option value="">
                        Selecione; outros valores serão bloqueados
                      </option>
                      <option value="__ALL_CONFIRMED__">
                        Todos os valores desta aba, confirmados para{" "}
                        {scope?.name}
                      </option>
                      {[
                        ...new Set(
                          sheet.rows.map((row) =>
                            String(
                              row[Number(mapping.source_sector)] ?? "",
                            ).trim(),
                          ),
                        ),
                      ]
                        .filter(Boolean)
                        .map((value) => (
                          <option key={value}>{value}</option>
                        ))}
                    </select>
                  </div>
                )}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-blue-600"
                  disabled={busy}
                  checked={confirmedSector}
                  onChange={(event) => {
                    setConfirmedSector(event.target.checked);
                    setConfirmedPreview(false);
                  }}
                />
                <span>
                  Conferi o setor de destino: <strong>{scope?.name}</strong>. Os
                  departamentos da fonte não serão convertidos automaticamente
                  em LSM ou CS.
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-blue-600"
                  disabled={busy}
                  checked={confirmedIdentifier}
                  onChange={(event) => {
                    setConfirmedIdentifier(event.target.checked);
                    setConfirmedPreview(false);
                  }}
                />
                <span>
                  Confirmo que a coluna de identificação contém um identificador
                  de RH, separado de senha ou matrícula usada para acesso.
                </span>
              </label>
              {sheet.formulaCells?.length > 0 && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-blue-600"
                    disabled={busy}
                    checked={confirmedFormulas}
                    onChange={(event) => {
                      setConfirmedFormulas(event.target.checked);
                      setConfirmedPreview(false);
                    }}
                  />
                  <span>
                    Conferi os valores de {sheet.formulaCells.length} células
                    com fórmulas. O cálculo da planilha não homologará direitos
                    nem saldos no LeoFlow.
                  </span>
                </label>
              )}
            </section>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                <strong>{preview.valid_count}</strong> linhas aptas à
                conferência · <strong>{preview.blocked_count}</strong>{" "}
                bloqueadas · <strong>{selectedRows.length}</strong> selecionadas
              </p>
              <Button
                variant="outline"
                onClick={downloadPreview}
                disabled={busy}
              >
                <Download className="mr-2 size-4" />
                Baixar prévia
              </Button>
              {preview.valid_count > 500 && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const allowed = new Set(
                      preview.rows
                        .filter((row) => !row.errors.length)
                        .slice(0, 500)
                        .map((row) => row.id),
                    );
                    setExcluded(
                      new Set(
                        preview.rows
                          .filter((row) => !allowed.has(row.id))
                          .map((row) => row.id),
                      ),
                    );
                    setConfirmedPreview(false);
                  }}
                >
                  Selecionar as primeiras 500 linhas aptas
                </Button>
              )}
            </div>
            <div className="people-panel">
              <PeopleTable
                pageSize={8}
                rows={preview.rows}
                columns={[
                  {
                    key: "selected",
                    label: "Selecionar",
                    render: (row) => (
                      <input
                        aria-label={`Selecionar linha ${row.source_row}`}
                        type="checkbox"
                        className="size-4 accent-blue-600"
                        disabled={busy || row.errors.length > 0 || !!result}
                        checked={!row.errors.length && !excluded.has(row.id)}
                        onChange={(event) => {
                          setExcluded((previous) => {
                            const next = new Set(previous);
                            event.target.checked
                              ? next.delete(row.id)
                              : next.add(row.id);
                            return next;
                          });
                          setConfirmedPreview(false);
                        }}
                      />
                    ),
                  },
                  { key: "source_row", label: "Linha" },
                  { key: "corporate_id", label: "Identificador RH" },
                  {
                    key: "payload",
                    label: "Dados normalizados",
                    render: (row) => (
                      <pre className="max-w-72 whitespace-pre-wrap break-words text-[10px]">
                        {JSON.stringify(row.payload, null, 2)}
                      </pre>
                    ),
                  },
                  {
                    key: "checks",
                    label: "Conferência",
                    render: (row) => (
                      <div className="max-w-80 space-y-1">
                        <PeopleStatus
                          status={row.errors.length ? "rejected" : "pending"}
                        >
                          {row.errors.length
                            ? "Bloqueada"
                            : "Pendente de conferência"}
                        </PeopleStatus>
                        {row.errors.map((message, index) => (
                          <p
                            key={`error-${index}`}
                            className="text-xs text-red-600 dark:text-red-300"
                          >
                            {message}
                          </p>
                        ))}
                        {row.warnings.map((message, index) => (
                          <p
                            key={`warning-${index}`}
                            className="text-xs text-amber-700 dark:text-amber-300"
                          >
                            {message}
                          </p>
                        ))}
                      </div>
                    ),
                  },
                ]}
              />
            </div>
            {result ? (
              <ImportResult result={result} previewRows={preview.rows} />
            ) : (
              <label className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm dark:border-blue-800 dark:bg-blue-950/40">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-blue-600"
                  disabled={busy || !selectedRows.length}
                  checked={confirmedPreview}
                  onChange={(event) =>
                    setConfirmedPreview(event.target.checked)
                  }
                />
                <span>
                  Conferi a prévia e autorizo gravar somente as{" "}
                  <strong>{selectedRows.length}</strong> linhas selecionadas
                  neste setor. Direitos e regras permanecem pendentes de
                  validação.
                </span>
              </label>
            )}
          </>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
          >
            {error}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Fechar
          </Button>
          <Button
            className="people-button"
            disabled={
              busy ||
              !preview ||
              !selectedRows.length ||
              selectedRows.length > 500 ||
              !confirmedPreview ||
              !/^[a-f0-9]{64}$/i.test(source?.file_hash || "") ||
              !!result ||
              workspace.data?.permissions?.manage_hr_records !== true
            }
            onClick={importSelected}
          >
            {importing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            Importar selecionados
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function ImportResult({ result, previewRows }) {
  const rows = result.rows || result.results || [];
  return (
    <Notice
      title="Resultado confirmado pelo servidor"
      text="Confira cada linha abaixo. Uma linha rejeitada não é representada como importada."
    >
      {rows.length ? (
        <div className="mt-2 space-y-2">
          {rows.map((row, index) => (
            <p
              key={row.source_row || index}
              className="flex flex-wrap items-center gap-2 text-xs"
            >
              <CheckSquare className="size-3" />
              Linha{" "}
              {row.source_row ??
                previewRows.find((item) => item.source_key === row.source_key)
                  ?.source_row ??
                index + 1}
              :{" "}
              <PeopleStatus
                status={
                  row.status === "imported" || row.success === true
                    ? "completed"
                    : row.status || "pending"
                }
              >
                {row.message ||
                  (row.status === "imported"
                    ? "Importada"
                    : row.status === "pending"
                      ? "Pendente de validação"
                      : row.status === "rejected"
                        ? `Rejeitada: ${row.error_code || "confira a linha"}`
                        : row.status) ||
                  (row.success === true ? "Importada" : "Confira o resultado")}
              </PeopleStatus>
            </p>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-xs">
          O servidor confirmou a operação. Atualize a base para conferir os
          registros e a auditoria.
        </p>
      )}
    </Notice>
  );
}
