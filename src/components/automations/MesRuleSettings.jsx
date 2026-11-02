import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BellRing, Copy, Pencil, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/lib/supabaseClient';
import {
  getWorkspaceContext,
  workspaceError,
} from '@/lib/sectorWorkspaceRuntime.mjs';
import { useMesAlertConfiguration } from '@/hooks/useMesAlertConfiguration';
import {
  describeMesRule,
  MES_RULE_SEVERITIES,
  MES_RULE_KINDS,
  MES_RULE_STAGES,
} from '@/lib/mesAlertConfiguration';
import { runOperationalAlertDiagnostics } from '@/lib/operationalAlertService';
import MesRuleEditor from './MesRuleEditor';

export default function MesRuleSettings() {
  const scope = getWorkspaceContext();
  const queryClient = useQueryClient();
  const config = useMesAlertConfiguration();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [editor, setEditor] = useState(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const [confirmedUpdate, setConfirmedUpdate] = useState(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const kinds = Object.keys(MES_RULE_KINDS),
    stages = Object.keys(MES_RULE_STAGES);
  const rules = [...(config.data?.rules || [])].sort(
    (a, b) =>
      Number(!!b.native_key) - Number(!!a.native_key) ||
      kinds.indexOf(a.kind) - kinds.indexOf(b.kind) ||
      stages.indexOf(a.stage) - stages.indexOf(b.stage) ||
      a.name.localeCompare(b.name, 'pt-BR')
  );
  const normalizeSearch = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const visibleRules = rules.filter(rule => (filter === 'all' || (filter === 'active' && rule.active) || (filter === 'paused' && !rule.active) || (filter === 'native' && rule.native_key) || (filter === 'custom' && !rule.native_key)) && normalizeSearch(`${rule.name} ${rule.cell || ''} ${MES_RULE_KINDS[rule.kind]} ${describeMesRule(rule)}`).includes(normalizeSearch(search)));
  const selectedEditor = editor?.id ? rules.find(rule => rule.id === editor.id) || editor : editor || rules[0] || null;
  const closeEditor = () => { setEditor(null); setConfirmedUpdate(null); setEditorRevision(value => value + 1); };
  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['mes-alert-configuration'],
    });
  };
  const save = async (form) => {
    if (busy) throw new Error('Aguarde o salvamento em andamento.');
    if (!scope || getWorkspaceContext() !== scope) throw workspaceError();
    setBusy(true);
    try {
      const fields = [
        'name',
        'kind',
        'stage',
        'cell',
        'threshold_minutes',
        'threshold_count',
        'window_minutes',
        'grace_days',
        'severity',
        'use_priority',
        'active',
      ];
      const payload = Object.fromEntries(fields.map((key) => [key, form[key]]));
      const query = form.id
        ? supabase
            .from('mes_alert_rules')
            .update(payload)
            .eq('id', form.id)
            .eq('revision', form.revision)
        : supabase
            .from('mes_alert_rules')
            .insert({ ...payload, sector_id: scope.id });
      const { data, error } = await query.select('id, revision, active');
      if (error) throw error;
      if (data?.length !== 1)
        throw new Error(
          'Esta regra foi alterada em outra sessão. Atualize a lista antes de salvar.'
        );
      if (getWorkspaceContext() !== scope) throw workspaceError();
      await refresh();
      toast.success(
        form.active ? 'Regra salva e ativa' : 'Regra salva e pausada'
      );
      return data[0];
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (rule) => {
    try {
      const updated = await save({ ...rule, active: !rule.active });
      setConfirmedUpdate({ id: updated.id, previousRevision: rule.revision, revision: updated.revision, active: updated.active });
    } catch (err) {
      toast.error(err.message || 'Não foi possível alterar a regra.');
    }
  };
  const check = async () => {
    setChecking(true);
    try {
      const result = await runOperationalAlertDiagnostics();
      if (!result.success) throw new Error(result.error);
      if (getWorkspaceContext() !== scope) throw workspaceError();
      // Update the diagnostic timestamp without starting another full diagnosis.
      queryClient.setQueriesData(
        {
          predicate: (q) =>
            q.queryKey[0] === 'mes-alert-diagnostic' &&
            q.queryKey[1] === scope.accountId &&
            q.queryKey[3] === scope.id &&
            q.queryKey[4] === scope.generation,
        },
        result
      );
      await queryClient.invalidateQueries({
        predicate: (q) =>
          typeof q.queryKey[0] === 'string' &&
          q.queryKey[0].includes('alert') &&
          ![
            'mes-alert-diagnostic',
            'mes-alert-diagnostic-access',
            'mes-alert-configuration',
          ].includes(q.queryKey[0]),
      });
      toast.success(
        `Verificação concluída: ${result.alertsTriggeredCount} condições encontradas.`
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setChecking(false);
    }
  };
  if (!scope)
    return (
      <div className="rounded-2xl border bg-card p-6">
        <p>Selecione um setor para configurar suas regras de alerta.</p>
        <Link className="text-primary underline" to="/setores">
          Ver setores
        </Link>
      </div>
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <BellRing className="h-5 w-5 text-primary" />
            Regras MES · {scope.name}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {rules.filter((r) => r.active).length} ativas ·{' '}
            {rules.filter((r) => !r.active).length} pausadas ·{' '}
            {rules.filter((r) => r.native_key).length} nativas
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={busy || config.isFetching}
            onClick={refresh}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Atualizar regras
          </Button>
          <Button
            disabled={busy || config.isError || !config.data}
            onClick={() => setEditor({})}
          >
            <Plus className="mr-2 h-4 w-4" />
            Nova regra
          </Button>
        </div>
      </div>
      <div className="admin-rules-help"><details><summary>Como os alertas são verificados</summary><p className="mt-2">As regras nativas já usam os limites atuais do sistema. Alterações valem
        na próxima verificação completa. Pausar interrompe novas detecções e
        preserva o histórico. A verificação automática acontece a cada 5 min com
        uma sessão ativa da gestão autorizada.</p></details>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={checking || busy || !config.data || config.isError}
            onClick={check}
          >
            {checking ? 'Verificando…' : 'Verificar alertas agora'}
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to="/alertas-mes">Abrir Alertas MES</Link>
          </Button>
        </div>
      </div>
      {config.isPending && <p role="status">Carregando regras do setor…</p>}
      {config.isError && (
        <p role="alert" className="text-destructive">
          Não foi possível carregar a configuração. {config.error?.message}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-label="Buscar regra de alerta"
          placeholder="Buscar regra por nome, condição ou célula…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-xl"
        />
        <select
          aria-label="Filtrar regras"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-10 rounded-xl border bg-background px-3 text-sm"
        >
          <option value="all">Todas as regras</option>
          <option value="active">Ativas</option>
          <option value="paused">Pausadas</option>
          <option value="native">Nativas</option>
          <option value="custom">Personalizadas</option>
        </select>
      </div>
      <div className="reference-rules-workspace"><div className="reference-rule-list lf-reference-table-wrap" aria-label="Lista de regras MES"><table><thead><tr>{['Regra', 'Célula', 'Condição', 'Ação', 'Estado', ''].map(label => <th key={label} className="text-left">{label}</th>)}</tr></thead><tbody>
        {visibleRules.map(rule => <tr key={rule.id} className={`border-t border-border/50 ${selectedEditor?.id === rule.id ? 'bg-primary/5' : ''}`}>
          <td><button type="button" disabled={busy} className="text-left text-xs font-semibold hover:text-primary" onClick={() => setEditor(rule)}>{rule.name}</button><p className="mt-1 text-[10px] text-muted-foreground">{rule.native_key ? 'Nativa' : 'Personalizada'} · {MES_RULE_SEVERITIES[rule.severity]}</p></td>
          <td><Badge variant="outline">{rule.cell || 'Todas as aplicáveis'}</Badge></td><td className="max-w-xs text-xs text-muted-foreground">{describeMesRule(rule)}</td>
          <td className="text-xs text-muted-foreground">Registrar alerta MES</td><td><div className="admin-rule-state"><button type="button" className="admin-rule-toggle" aria-pressed={Boolean(rule.active)} disabled={busy} onClick={() => toggle(rule)} aria-label={`${rule.active ? 'Pausar' : 'Ativar'} ${rule.name}`}><span /></button><span>{rule.active ? 'Ativa' : 'Pausada'}</span></div></td>
          <td><div className="flex gap-1"><Button size="icon" variant="ghost" disabled={busy} aria-label={`Editar ${rule.name}`} onClick={() => setEditor(rule)}><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" disabled={busy} aria-label={`Duplicar ${rule.name}`} onClick={() => setEditor({ ...rule, id: undefined, native_key: null, name: `${rule.name} (cópia)`, active: false })}><Copy className="h-4 w-4" /></Button></div></td>
        </tr>)}
        {!config.isPending && !config.isError && !visibleRules.length && <tr><td colSpan={6} className="py-10 text-center text-sm text-muted-foreground">Nenhuma regra encontrada. Ajuste a busca ou crie uma nova regra.</td></tr>}
      </tbody></table><p className="px-4 py-3 border-t text-xs text-muted-foreground">{visibleRules.length} de {rules.length} regras cadastradas</p>
      </div><aside className="min-w-0">{selectedEditor ? (
        <MesRuleEditor
          embedded
          key={`${selectedEditor.id || selectedEditor.name || 'new'}:${editorRevision}`}
          rule={Object.keys(selectedEditor).length ? selectedEditor : null}
          cells={scope.cells.map((c) => c.name)}
          onClose={closeEditor}
          onSave={save}
          busy={busy}
          confirmedUpdate={confirmedUpdate}
        />
      ) : <section className="reference-surface reference-rule-placeholder"><BellRing className="h-9 w-9 text-primary" /><h3 className="font-bold">Configurar uma regra</h3><p className="text-sm text-muted-foreground">Selecione Editar na lista ou crie uma regra para ajustar condição, célula, prazo e gravidade.</p></section>}</aside></div>
    </div>
  );
}
