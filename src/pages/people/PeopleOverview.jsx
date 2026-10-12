import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Users,
  Plus,
  Pencil,
  CalendarDays,
  Clock3,
  Umbrella,
  ArrowUpRight,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getUnitLabel } from "@/lib/productionUnitRules";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import PeopleRecordEditor from "@/components/people/PeopleRecordEditor";
import PeopleImportDialog from "@/components/people/PeopleImportDialog";
import PeopleCapacityExport from "@/components/people/PeopleCapacityExport";
import PeopleConfiguration from "@/components/people/PeopleConfiguration";
import {
  PeopleScope,
  PeoplePageShell,
  PeopleFilters,
  PeopleStatCard,
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  CompletenessNotice,
  Notice,
  usePeopleFilters,
} from "@/components/people/PeopleShared";
import {
  civilDate,
  fmtNumber,
  personForEmployment,
  rowMatches,
  employmentMatches,
  canEditPeopleEntity,
} from "@/components/people/peoplePresentation";

export default function PeopleOverview() {
  return <PeopleScope component={Overview} />;
}
function Overview() {
  const filters = usePeopleFilters();
  const workspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cell,
    shift: filters.shift,
  });
  const data = workspace.data || {};
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const operatorId = new URLSearchParams(filters.query).get("operator") || "";
  const manage = data.permissions?.manage_hr_records === true;
  const scheduling = data.permissions?.manage_schedules === true;
  const employees = (data.employees || []).filter(
    (item) =>
      (!operatorId || item.operator_id === operatorId) &&
      `${item.name} ${item.corporate_id || ""}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      ((!filters.cell && !filters.shift) ||
        (data.employments || []).some(
          (employment) =>
            employment.employee_id === item.id &&
            employmentMatches(data, employment.id, filters),
        )),
  );
  const capacityRows = (data.capacity?.rows || []).filter((item) =>
    rowMatches(item, filters),
  );
  const totals = data.capacity?.totals || {};
  const link = (path) => `${path}?${filters.query}`;
  const employmentRows = (data.employments || []).filter((item) =>
    employees.some((person) => person.id === item.employee_id),
  );
  if (new URLSearchParams(filters.query).get("tab") === "references")
    return (
      <PeoplePageShell
        title="Referências de pessoas"
        description="Empregadores, calendários, competências e habilitações do setor, sem abrir as demais configurações administrativas."
        icon={Users}
        workspace={workspace}
        actions={
          <Button
            variant="outline"
            className="people-button-outline"
            onClick={() => filters.setFilter("tab", "")}
          >
            Voltar à visão geral
          </Button>
        }
      >
        <PeopleConfiguration workspace={workspace} />
      </PeoplePageShell>
    );
  return (
    <PeoplePageShell
      title="Pessoas e capacidade"
      description="Planeje férias e disponibilidade com a mesma base de colaboradores, setores e metas do LeoFlow."
      icon={Users}
      workspace={workspace}
      actions={
        <>
          <PeopleCapacityExport workspace={workspace} filters={filters} />
          {(manage || scheduling) && (
            <Button
              variant="outline"
              className="people-button-outline"
              onClick={() => filters.setFilter("tab", "references")}
            >
              Referências e configurações
            </Button>
          )}
          {manage && (
            <Button
              variant="outline"
              className="people-button-outline"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="size-4" />
              Migrar base
            </Button>
          )}
          {manage && (
            <Button
              className="people-button"
              onClick={() =>
                setEditor({
                  entity: "employee",
                  preset: (data.operators || []).some(
                    (item) => item.id === operatorId,
                  )
                    ? { operator_id: operatorId }
                    : {},
                })
              }
            >
              <Plus className="size-4" />
              Novo colaborador
            </Button>
          )}
        </>
      }
    >
      <PeopleFilters
        filters={filters}
        cells={getWorkspaceContext()?.cells || []}
        search={search}
        onSearch={setSearch}
      />
      <CompletenessNotice capacity={data.capacity} />
      {operatorId && (
        <Notice
          title="Colaborador vinculado ao operador"
          text="O filtro utiliza o vínculo explícito por UUID. Nome e matrícula de acesso não são usados para associar identidades."
        >
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => filters.setFilter("operator", "")}
          >
            Mostrar todos os colaboradores
          </Button>
        </Notice>
      )}
      <div className="people-kpis">
        <PeopleStatCard
          label="Colaboradores cadastrados"
          value={data.employees?.length}
          icon={Users}
          hint="Identidades de RH do setor"
        />
        <PeopleStatCard
          label="Horas escaladas"
          value={totals.scheduled_hours}
          unit="h"
          icon={Clock3}
          to={link("/capacidade-pessoas")}
        />
        <PeopleStatCard
          label="Horas disponíveis"
          value={totals.available_hours}
          unit="h"
          icon={CalendarDays}
          estimated
          to={link("/capacidade-pessoas")}
        />
        <PeopleStatCard
          label="Horas de férias"
          value={totals.vacation_hours}
          unit="h"
          icon={Umbrella}
          to={link("/ferias")}
          hint="Interseção com a escala"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["/ferias", "Férias e planejamento", "Saldos, solicitações e prazos"],
          [
            "/calendario-pessoas",
            "Calendário de pessoas",
            "Disponibilidade ao longo do ano",
          ],
          ["/ausencias", "Ausências", "Intervalos e retornos confirmados"],
          [
            "/capacidade-pessoas",
            "Capacidade e cobertura",
            "Previsão, metas e cenários",
          ],
        ].map(([path, title, description]) => (
          <Link
            key={path}
            className="people-panel flex items-center justify-between gap-3 p-4 transition-colors hover:border-blue-400"
            to={link(path)}
          >
            <div>
              <p className="text-sm font-bold">{title}</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {description}
              </p>
            </div>
            <ArrowUpRight className="size-4 shrink-0 text-blue-600" />
          </Link>
        ))}
      </div>
      <PeoplePanel
        title="Capacidade prevista e meta"
        description="A comparação preserva dia, turno, recurso e unidade; valores desconhecidos permanecem sem cálculo."
      >
        <PeopleTable
          rows={capacityRows}
          columns={[
            { key: "date", label: "Dia", render: (row) => civilDate(row.date) },
            {
              key: "cell",
              label: "Célula",
              render: (row) => row.cell || row.cell_name,
            },
            { key: "shift", label: "Turno" },
            {
              key: "unit",
              label: "Unidade",
              render: (row) => getUnitLabel(row.unit),
            },
            {
              key: "estimated_capacity",
              label: "Previsto",
              numeric: true,
              render: (row) => fmtNumber(row.estimated_capacity),
            },
            {
              key: "goal",
              label: "Meta vigente",
              numeric: true,
              render: (row) => fmtNumber(row.goal),
            },
            {
              key: "comparison",
              label: "Comparação",
              render: (row) => <CapacityBar row={row} />,
            },
          ]}
          empty="Cadastre e valide as escalas e os modelos para obter uma previsão comparável."
        />
      </PeoplePanel>
      <PeoplePanel
        title="Colaboradores"
        description="Uma identidade de RH pode existir sem login. Credenciais operacionais não aparecem nesta base."
      >
        <PeopleTable
          rows={employees}
          columns={[
            { key: "name", label: "Colaborador" },
            {
              key: "corporate_id",
              label: "Identificador de RH",
              render: (row) => row.corporate_id || "Pendente",
            },
            {
              key: "active",
              label: "Situação",
              render: (row) => (
                <PeopleStatus
                  status={row.active === false ? "inactive" : "active"}
                />
              ),
            },
            {
              key: "contracts",
              label: "Vínculos",
              render: (row) =>
                (data.employments || []).filter(
                  (item) => item.employee_id === row.id,
                ).length,
            },
            ...(manage
              ? [
                  {
                    key: "actions",
                    label: "Ações",
                    render: (row) => (
                      <div className="people-row-actions">
                        <Button
                          variant="ghost"
                          onClick={() =>
                            setEditor({ entity: "employee", record: row })
                          }
                        >
                          <Pencil className="mr-1 size-3.5" />
                          Editar {row.name}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "employment",
                              preset: { employee_id: row.id },
                            })
                          }
                        >
                          Novo vínculo
                        </Button>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
          empty="Nenhum colaborador cadastrado. O sistema não copia senhas ou inventa vínculos de trabalho."
        />
      </PeoplePanel>
      {(manage || scheduling) && (
        <PeoplePanel
          title="Vínculos e escala"
          description="As alocações possuem vigência. Uma autorização de acesso não comprova competência ou presença."
        >
          <PeopleTable
            rows={employmentRows}
            columns={[
              {
                key: "person",
                label: "Colaborador",
                render: (row) => personForEmployment(data, row.id).name,
              },
              ...(manage
                ? [
                    {
                      key: "admission_date",
                      label: "Admissão",
                      render: (row) => civilDate(row.admission_date),
                    },
                    {
                      key: "regime",
                      label: "Regime",
                      render: (row) => row.regime || "Pendente",
                    },
                    {
                      key: "validation_status",
                      label: "Validação",
                      render: (row) => (
                        <PeopleStatus status={row.validation_status} />
                      ),
                    },
                  ]
                : []),
              {
                key: "actions",
                label: "Cadastros",
                render: (row) => (
                  <div className="people-row-actions">
                    {manage && (
                      <>
                        <Button
                          variant="ghost"
                          onClick={() =>
                            setEditor({ entity: "employment", record: row })
                          }
                        >
                          Editar vínculo
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "vacation_period",
                              preset: { employment_id: row.id },
                            })
                          }
                        >
                          Período aquisitivo
                        </Button>
                      </>
                    )}
                    {scheduling && (
                      <>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "allocation",
                              preset: { employment_id: row.id },
                            })
                          }
                        >
                          Alocação
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "schedule",
                              preset: { employment_id: row.id },
                            })
                          }
                        >
                          Jornada
                        </Button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </PeoplePanel>
      )}
      {scheduling && (
        <PeoplePanel
          title="Jornadas cadastradas"
          description="A data operacional e os horários explícitos atendem também a turnos que cruzam a meia-noite."
        >
          <PeopleTable
            rows={(data.schedules || []).filter(
              (row) =>
                rowMatches(row, filters) &&
                row.work_date >= filters.from &&
                row.work_date <= filters.to,
            )}
            columns={[
              {
                key: "person",
                label: "Colaborador",
                render: (row) =>
                  personForEmployment(data, row.employment_id, row.employee_id)
                    .name,
              },
              {
                key: "work_date",
                label: "Data operacional",
                render: (row) => civilDate(row.work_date),
              },
              { key: "cell_name", label: "Célula" },
              { key: "shift", label: "Turno" },
              {
                key: "actions",
                label: "Ações",
                render: (row) => (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setEditor({ entity: "schedule", record: row })
                    }
                  >
                    Editar jornada
                  </Button>
                ),
              },
            ]}
          />
        </PeoplePanel>
      )}
      <Notice
        title="Integração com a produção"
        text="Férias e ausências contextualizam a cobertura. Elas não alteram automaticamente a meta, a revisão publicada do PCP, a produção atribuída ou o cálculo oficial do OEE."
      />
      {editor && canEditPeopleEntity(data.permissions, editor.entity) && (
        <PeopleRecordEditor
          key={`${editor.entity}:${editor.record?.id || "new"}`}
          {...editor}
          workspace={workspace}
          onClose={() => setEditor(null)}
        />
      )}
      {importOpen && manage && (
        <PeopleImportDialog
          workspace={workspace}
          onClose={() => setImportOpen(false)}
        />
      )}
    </PeoplePageShell>
  );
}
function CapacityBar({ row }) {
  if (
    row.goal == null ||
    row.estimated_capacity == null ||
    Number(row.goal) <= 0
  )
    return (
      <span className="text-xs text-muted-foreground">Sem base comparável</span>
    );
  const ratio = Number(row.estimated_capacity) / Number(row.goal);
  return (
    <div className="min-w-28">
      <div className="mb-1 flex justify-between gap-2 text-xs">
        <span>Estimativa / meta</span>
        <strong>{fmtNumber(ratio * 100, "%")}</strong>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className={`h-full rounded-full ${ratio >= 1 ? "bg-emerald-500" : "bg-amber-500"}`}
          style={{ width: `${Math.min(Math.max(ratio, 0), 1) * 100}%` }}
        />
      </div>
    </div>
  );
}
