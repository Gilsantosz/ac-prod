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
  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['mes-alert-configuration'],
    });
  };
  const save = async (form) => {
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
      const { data, error } = await query.select('id');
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
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (rule) => {
    try {
      await save({ ...rule, active: !rule.active });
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
      <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-sm leading-relaxed text-blue-950 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100">
        As regras nativas já usam os limites atuais do sistema. Alterações valem
        na próxima verificação completa. Pausar interrompe novas detecções e
        preserva o histórico. A verificação automática acontece a cada 5 min com
        uma sessão ativa da gestão autorizada.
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
          placeholder="Buscar por nome ou condição…"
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
      <div className="grid gap-3 xl:grid-cols-2">
        {rules
          .filter(
            (r) =>
              (filter === 'all' ||
                (filter === 'active' && r.active) ||
                (filter === 'paused' && !r.active) ||
                (filter === 'native' && r.native_key) ||
                (filter === 'custom' && !r.native_key)) &&
              `${r.name} ${MES_RULE_KINDS[r.kind]} ${describeMesRule(r)}`
                .toLocaleLowerCase('pt-BR')
                .includes(search.toLocaleLowerCase('pt-BR'))
          )
          .map((rule) => (
            <div
              key={rule.id}
              className="rounded-2xl border border-border/60 bg-card p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-semibold">{rule.name}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {describeMesRule(rule)}
                  </p>
                </div>
                <Badge variant={rule.active ? 'secondary' : 'outline'}>
                  {rule.active ? 'Ativa' : 'Pausada'}
                </Badge>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
                <span className="text-xs text-muted-foreground">
                  {rule.native_key ? 'Nativa' : 'Personalizada'} ·{' '}
                  {MES_RULE_SEVERITIES[rule.severity]}
                </span>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setEditor(rule)}
                    aria-label={`Editar ${rule.name}`}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" />
                    Editar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      setEditor({
                        ...rule,
                        id: undefined,
                        native_key: null,
                        name: `${rule.name} (cópia)`,
                        active: false,
                      })
                    }
                    aria-label={`Duplicar ${rule.name}`}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant={rule.active ? 'outline' : 'default'}
                    disabled={busy}
                    onClick={() => toggle(rule)}
                    aria-label={`${rule.active ? 'Pausar' : 'Ativar'} ${rule.name}`}
                  >
                    {rule.active ? 'Pausar' : 'Ativar'}
                  </Button>
                </div>
              </div>
            </div>
          ))}
      </div>
      {editor && (
        <MesRuleEditor
          key={editor.id || editor.name || 'new'}
          rule={Object.keys(editor).length ? editor : null}
          cells={scope.cells.map((c) => c.name)}
          onClose={() => setEditor(null)}
          onSave={save}
          busy={busy}
        />
      )}
    </div>
  );
}
