import { useState } from "react";
import { Plus, Save, Loader2, Building2, CalendarDays, Settings2, Search, ShieldCheck, Info, Edit2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import PeopleRecordEditor from "./PeopleRecordEditor";
import {
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  Notice,
  PeopleScope,
} from "./PeopleShared";
import {
  civilToday,
  civilDate,
  monthLast,
  canEditPeopleEntity,
} from "./peoplePresentation";
import "./peopleDesign.css";
import "@/styles/people-reference-v3.css";

export default function PeopleConfiguration({ workspace }) {
  return workspace ? (
    <Configuration providedWorkspace={workspace} />
  ) : (
    <PeopleScope component={Configuration} />
  );
}
function Configuration({ providedWorkspace }) {
  const today = civilToday();
  const localWorkspace = usePeopleWorkspace({
    from: `${today.slice(0, 7)}-01`,
    to: monthLast(today),
    enabled: !providedWorkspace,
    capacity: false,
    goals: false,
  });
  const workspace = providedWorkspace || localWorkspace;
  const [editor, setEditor] = useState(null);
  const [search, setSearch] = useState('');
  const [employerFilter, setEmployerFilter] = useState('all');
  const [activeSection, setActiveSection] = useState('employers');
  const data = workspace.data || {};
  const hr = data.permissions?.manage_hr_records === true;
  const scheduling = hr || data.permissions?.manage_schedules === true;
  const scope = getWorkspaceContext();
  const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const term = normalize(search.trim());
  const matches = (...values) => !term || values.some(value => normalize(value).includes(term));
  const employers = (data.employers || []).filter(row => (employerFilter === 'all' || row.id === employerFilter) && matches(row.name, row.establishment_name, row.corporate_registration));
  const calendars = (data.calendars || []).filter(row => matches(row.name, row.timezone));
  const skills = (data.skills || []).filter(row => matches(row.name));
  const employeeSkills = (data.employee_skills || []).filter(row => matches(data.employees?.find(employee => employee.id === row.employee_id)?.name, data.skills?.find(skill => skill.id === row.skill_id)?.name));
  const sections = [['employers', 'Empregadores e estabelecimentos', Building2], ['calendars', 'Calendários aplicáveis', CalendarDays], ['skills', 'Competências e habilitações', Settings2], ['approvals', 'Homologação e aprovações', ShieldCheck]];
  if (workspace.isLoading)
    return (
      <p
        role="status"
        className="flex items-center gap-2 p-5 text-sm text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" />
        Carregando configuração de pessoas...
      </p>
    );
  if (workspace.error)
    return (
      <Notice
        warning
        title="Não foi possível carregar a configuração"
        text={workspace.error.message}
      >
        <Button
          variant="outline"
          className="mt-3"
          onClick={() => workspace.refetch()}
        >
          Tentar novamente
        </Button>
      </Notice>
    );
  return (
    <div className="people-reference-configuration people-reference-v3 space-y-5">
      <header className="people-reference-v3-heading">
        <div><p className="people-v3-eyebrow">Configurações / Pessoas {scope?.name ? `· ${scope.name}` : ''}</p><h2>Referências de pessoas</h2><p>Cadastre e mantenha as referências utilizadas na gestão de pessoas.</p></div>
        <div className="people-reference-v3-filters"><label><Search aria-hidden="true" /><Input aria-label="Buscar referências de pessoas" placeholder="Buscar referências..." value={search} onChange={event => setSearch(event.target.value)} /></label><select aria-label="Filtrar empregadores por unidade" value={employerFilter} onChange={event => setEmployerFilter(event.target.value)}><option value="all">Todas as unidades</option>{(data.employers || []).map(row => <option key={row.id} value={row.id}>{row.establishment_name || row.name}</option>)}</select></div>
      </header>
      <nav className="people-reference-v3-nav" aria-label="Referências de pessoas">{sections.map(([id, label, Icon]) => <button type="button" key={id} aria-current={activeSection === id ? 'location' : undefined} onClick={() => { setActiveSection(id); document.getElementById(`people-reference-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }}><Icon aria-hidden="true" />{label}</button>)}</nav>
      {!hr && (
        <Notice
          title="Autorização específica de RH necessária"
          text="A gestão de cadastros laborais e a homologação exigem a permissão de RH. Ser administrador não atribui essa finalidade automaticamente."
        />
      )}
      <div id="people-reference-employers" className="people-reference-v3-section">
      <PeoplePanel
        title="Empregadores e estabelecimentos"
        visualKind="employer"
        description="Cadastre os empregadores, seus estabelecimentos e o fuso utilizado pela equipe."
        actions={
          hr && (
            <Button
              className="people-button-outline"
              variant="outline"
              onClick={() => setEditor({ entity: "employer" })}
            >
              <Plus className="size-4" />
              Novo empregador
            </Button>
          )
        }
      >
        <PeopleTable
          key={`employers:${search}:${employerFilter}`}
          rows={employers}
          pageSize={5}
          empty="Nenhum empregador encontrado para os filtros selecionados."
          columns={[
            { key: "name", label: "Empregador" },
            { key: "corporate_registration", label: "CNPJ / Documento" },
            { key: "establishment_name", label: "Estabelecimento" },
            { key: "timezone", label: "Fuso" },
            {
              key: "validated",
              label: "Validação",
              render: (row) => (
                <PeopleStatus
                  status={row.validated ? "validated" : "pending"}
                />
              ),
            },
            ...(hr
              ? [
                  {
                    key: "actions",
                    label: "Ações",
                    render: (row) => (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setEditor({ entity: "employer", record: row })
                        }
                      >
                        Editar empregador
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
        <p className="people-reference-v3-info"><Info aria-hidden="true" />O empregador e o estabelecimento são referências cadastrais. A qualificação e o acesso operacional são verificados nos respectivos cadastros.</p>
      </PeoplePanel>
      </div>
      <div className="people-reference-configuration-grid">
      <div id="people-reference-calendars" className="people-reference-v3-section">
      <PeoplePanel
        title="Calendários aplicáveis"
        visualKind="calendar"
        description="Defina os calendários e jornadas utilizados pela equipe."
        actions={
          hr && (
            <Button
              className="people-button-outline"
              variant="outline"
              onClick={() => setEditor({ entity: "calendar" })}
            >
              <Plus className="size-4" />
              Novo calendário
            </Button>
          )
        }
      >
        <PeopleTable
          key={`calendars:${search}`}
          rows={calendars}
          pageSize={5}
          empty="Nenhum calendário encontrado."
          columns={[
            { key: "name", label: "Calendário" },
            {
              key: "days",
              label: "Dias cadastrados",
              render: (row) => row.days?.length || 0,
            },
            {
              key: "validation_status",
              label: "Validação",
              render: (row) => <PeopleStatus status={row.validation_status} />,
            },
            ...(hr
              ? [
                  {
                    key: "actions",
                    label: "Ações",
                    render: (row) => (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Editar calendário ${row.name}`}
                        onClick={() =>
                          setEditor({ entity: "calendar", record: row })
                        }
                      >
                        <Edit2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </PeoplePanel>
      </div>
      <div id="people-reference-skills" className="people-reference-v3-section">
      <PeoplePanel
        title="Competências e habilitações"
        visualKind="skill"
        description="Cadastre competências e acompanhe as habilitações e vigências."
        actions={
          scheduling && (
            <div className="flex flex-wrap gap-2">
              <Button
                className="people-button-outline"
                variant="outline"
                onClick={() => setEditor({ entity: "skill" })}
              >
                <Plus className="size-4" />
                Competência
              </Button>
              <Button
                className="people-button-outline"
                variant="outline"
                onClick={() => setEditor({ entity: "employee_skill" })}
              >
                <Plus className="size-4" />
                Habilitação
              </Button>
            </div>
          )
        }
      >
        <PeopleTable
          key={`skills:${search}`}
          rows={skills}
          pageSize={5}
          empty="Nenhuma competência encontrada."
          columns={[
            { key: "name", label: "Competência" },
            {
              key: "critical",
              label: "Tipo",
              render: (row) => (row.critical ? "Crítica" : "Operacional"),
            },
            ...(scheduling
              ? [
                  {
                    key: "actions",
                    label: "Ações",
                    render: (row) => (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setEditor({ entity: "skill", record: row })
                        }
                      >
                        Editar competência
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
        <details className="people-reference-v3-qualifications"><summary>Habilitações por colaborador <span>{employeeSkills.length}</span></summary><PeopleTable
          key={`employee-skills:${search}`}
          rows={employeeSkills}
          pageSize={5}
          empty="Nenhuma habilitação encontrada."
          columns={[
            {
              key: "employee",
              label: "Colaborador",
              render: (row) =>
                data.employees?.find((item) => item.id === row.employee_id)
                  ?.name || "Indisponível",
            },
            {
              key: "skill",
              label: "Competência",
              render: (row) =>
                data.skills?.find((item) => item.id === row.skill_id)?.name ||
                "Indisponível",
            },
            {
              key: "valid_from",
              label: "Desde",
              render: (row) => civilDate(row.valid_from),
            },
            {
              key: "valid_until",
              label: "Até",
              render: (row) =>
                row.valid_until
                  ? civilDate(row.valid_until)
                  : "Sem fim cadastrado",
            },
            {
              key: "validation_status",
              label: "Validação",
              render: (row) => <PeopleStatus status={row.validation_status} />,
            },
            ...(scheduling
              ? [
                  {
                    key: "actions",
                    label: "Ações",
                    render: (row) => (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setEditor({ entity: "employee_skill", record: row })
                        }
                      >
                        Editar habilitação
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        /></details>
      </PeoplePanel>
      </div>
      <div id="people-reference-approvals" className="people-reference-v3-section">
      {data.permissions?.manage_configuration && (
        <ConfigurationControls key={scope?.generation} workspace={workspace} />
      )}
      {!data.permissions?.manage_configuration && <PeoplePanel title={<><span className="people-reference-approval-icon"><ShieldCheck aria-hidden="true" /></span>Homologação e aprovações</>} description="Parâmetros e declarações responsáveis."><Notice title="Visualização de referências" text="A edição das homologações está disponível aos responsáveis autorizados pela gestão de pessoas." /></PeoplePanel>}
      </div>
      </div>
      {editor?.entity === "calendar" && hr ? (
        <PeopleCalendarEditor
          key={editor.record?.id || "new"}
          record={editor.record}
          workspace={workspace}
          onClose={() => setEditor(null)}
        />
      ) : (
        editor &&
        canEditPeopleEntity(data.permissions, editor.entity) && (
          <PeopleRecordEditor
            key={`${editor.entity}:${editor.record?.id || "new"}`}
            {...editor}
            workspace={workspace}
            onClose={() => setEditor(null)}
          />
        )
      )}
    </div>
  );
}
function ConfigurationControls({ workspace }) {
  const [form, setForm] = useState(() => ({ ...workspace.data.config }));
  const [revision, setRevision] = useState(workspace.data.config.revision);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const permissions = workspace.data.permissions;
  const hr = permissions.manage_hr_records === true;
  const officialAllowed =
    hr &&
    permissions.approve_vacations === true &&
    form.rules_homologated &&
    form.calendar_homologated &&
    form.balances_homologated;
  const flags = [
    ["pilot_enabled", "Habilitar pessoas e capacidade no setor"],
    ["rules_homologated", "Regras e instrumento coletivo homologados pelo RH"],
    [
      "calendar_homologated",
      "Calendários individuais conferidos e homologados",
    ],
    [
      "balances_homologated",
      "Direitos e saldos reconciliados com a fonte oficial",
    ],
    ["official_approvals_enabled", "Permitir aprovação oficial de férias"],
  ];
  return (
    <PeoplePanel
      title={<><span className="people-reference-approval-icon"><ShieldCheck aria-hidden="true" /></span>Homologação e aprovações</>}
      description="Parâmetros e declarações responsáveis do setor."
    >
      <PeopleTable pageSize={5} rows={flags.map(([id, name]) => ({ id, name, enabled: Boolean(form[id]) }))} columns={[
        { key: 'name', label: 'Parâmetro' },
        { key: 'enabled', label: 'Situação', render: row => <PeopleStatus status={row.enabled ? 'active' : 'inactive'}>{row.enabled ? 'Habilitado' : 'Pendente'}</PeopleStatus> },
      ]} />
      <details className="people-reference-v3-qualifications"><summary>Editar homologação e aprovações</summary>
      <form
        className="space-y-4 p-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setError("");
          setSaved(false);
          try {
            const payload = Object.fromEntries(
              flags.map(([key]) => [key, Boolean(form[key])]),
            );
            const result = await workspace.command({
              entity: "config",
              operation: "save",
              payload,
              expectedRevision: revision,
            });
            setRevision(
              result.record?.revision || result.revision || revision + 1,
            );
            setSaved(true);
            setConfirmed(false);
          } catch (failure) {
            setError(
              failure.message || "Não foi possível salvar a configuração.",
            );
          }
        }}
      >
        <Notice
          warning
          title="Declaração responsável"
          text="Não marque uma homologação apenas para remover um bloqueio. A aprovação oficial ainda revalida contrato, calendário, saldo, documentos, conflitos e cobertura no servidor."
        />
        <div className="space-y-3">
          {flags.map(([key, label]) => (
            <label key={key} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-blue-600"
                disabled={
                  workspace.isSaving ||
                  (key !== "pilot_enabled" && !hr) ||
                  (key === "official_approvals_enabled" &&
                    !officialAllowed &&
                    !form[key])
                }
                checked={Boolean(form[key])}
                onChange={(event) => {
                  setForm((previous) => ({
                    ...previous,
                    [key]: event.target.checked,
                    ...([
                      "rules_homologated",
                      "calendar_homologated",
                      "balances_homologated",
                    ].includes(key) && !event.target.checked
                      ? { official_approvals_enabled: false }
                      : {}),
                  }));
                  setConfirmed(false);
                  setSaved(false);
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <label className="flex items-start gap-2 rounded-xl border border-border p-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-blue-600"
            checked={confirmed}
            disabled={workspace.isSaving}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>
            Conferi as referências e assumo a responsabilidade por esta
            configuração do setor.
          </span>
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        {saved && (
          <p
            role="status"
            className="text-sm text-emerald-700 dark:text-emerald-300"
          >
            Configuração confirmada pelo servidor.
          </p>
        )}
        <Button
          type="submit"
          className="people-button"
          disabled={workspace.isSaving || !confirmed}
        >
          {workspace.isSaving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <ShieldCheck className="size-4" />
          )}
          Salvar configuração
        </Button>
      </form>
      </details>
    </PeoplePanel>
  );
}
function PeopleCalendarEditor({ record, workspace, onClose }) {
  const [name, setName] = useState(record?.name || "");
  const [timezone, setTimezone] = useState(
    record?.timezone || "America/Sao_Paulo",
  );
  const [source, setSource] = useState(record?.source || "");
  const [validation, setValidation] = useState(
    record?.validation_status || "pending",
  );
  const [days, setDays] = useState(record?.days || []);
  const [date, setDate] = useState(civilToday());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dayField = (index, key, value) =>
    setDays((previous) =>
      previous.map((item, position) =>
        position === index ? { ...item, [key]: value } : item,
      ),
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="leoflow-design-dialog people-dialog">
        <DialogHeader>
          <DialogTitle>{record ? "Editar" : "Novo"} calendário</DialogTitle>
          <DialogDescription>
            Cadastre dias civis de forma explícita, com fonte e validação
            responsável. Folgas não são deduzidas do dia da semana.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError("");
            try {
              await workspace.command({
                entity: "calendar",
                operation: "save",
                payload: {
                  ...(record?.id ? { id: record.id } : {}),
                  name,
                  timezone,
                  source: source || null,
                  validation_status: validation,
                  days: [...days].sort((a, b) => a.date.localeCompare(b.date)),
                },
                expectedRevision: record?.revision,
              });
              onClose();
            } catch (failure) {
              setError(
                failure.message || "Não foi possível salvar o calendário.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy} className="people-form-grid">
            <div className="space-y-1.5">
              <Label htmlFor="people-calendar-name">Nome *</Label>
              <Input
                id="people-calendar-name"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="people-calendar-zone">Fuso IANA *</Label>
              <Input
                id="people-calendar-zone"
                required
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="people-calendar-source">
                Fonte / revisão do calendário
              </Label>
              <Input
                id="people-calendar-source"
                required={validation === "validated"}
                value={source}
                onChange={(event) => setSource(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="people-calendar-validation">Validação</Label>
              <select
                id="people-calendar-validation"
                className="people-field"
                value={validation}
                onChange={(event) => setValidation(event.target.value)}
              >
                <option value="pending">Pendente</option>
                <option value="validated">Validado pelo responsável</option>
              </select>
            </div>
          </fieldset>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-36 flex-1 space-y-1.5">
              <Label htmlFor="people-calendar-day">Adicionar dia</Label>
              <Input
                id="people-calendar-day"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                disabled={busy}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={
                busy || !date || days.some((item) => item.date === date)
              }
              onClick={() =>
                setDays((previous) => [
                  ...previous,
                  {
                    date,
                    is_workday: false,
                    holiday: false,
                    weekly_rest: false,
                    compensatory_rest: false,
                    label: "",
                  },
                ])
              }
            >
              <Plus className="mr-1 size-4" />
              Adicionar dia
            </Button>
          </div>
          <div className="max-h-64 space-y-3 overflow-y-auto">
            {days.map((day, index) => (
              <div
                key={day.date}
                className="space-y-2 rounded-xl border border-border p-3"
              >
                <div className="flex items-center justify-between">
                  <strong className="text-sm">{civilDate(day.date)}</strong>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      setDays((previous) =>
                        previous.filter((_, position) => position !== index),
                      )
                    }
                  >
                    Remover dia
                  </Button>
                </div>
                <div className="flex flex-wrap gap-3">
                  {[
                    ["is_workday", "Trabalho permitido"],
                    ["holiday", "Feriado"],
                    ["weekly_rest", "Repouso semanal"],
                    ["compensatory_rest", "Folga compensatória"],
                  ].map(([key, label]) => (
                    <label
                      key={key}
                      className="flex items-center gap-1.5 text-xs"
                    >
                      <input
                        type="checkbox"
                        className="size-4 accent-blue-600"
                        disabled={busy}
                        checked={Boolean(day[key])}
                        onChange={(event) =>
                          dayField(index, key, event.target.checked)
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <Input
                  aria-label={`Referência do dia ${civilDate(day.date)}`}
                  value={day.label || ""}
                  placeholder="Referência do feriado ou da escala"
                  disabled={busy}
                  onChange={(event) =>
                    dayField(index, "label", event.target.value)
                  }
                />
              </div>
            ))}
          </div>
          {!days.length && (
            <Notice
              title="Calendário sem datas"
              text="O cadastro permanece pendente. Aprovações exigem os dias e repousos aplicáveis ao início do gozo; nenhum feriado é presumido."
            />
          )}
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancelar
            </Button>
            <Button
              className="people-button"
              type="submit"
              disabled={busy || (validation === "validated" && !days.length)}
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              Salvar calendário
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
