import { useState } from 'react';
import { base44 } from '@/lib/localDb';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import RuleForm from '@/components/automations/RuleForm';
import RuleList from '@/components/automations/RuleList';
import MesRuleSettings from '@/components/automations/MesRuleSettings';
import { supabase } from '@/lib/supabaseClient';
import { fetchCompleteAlertInput } from '@/lib/alertDiagnosticInput';
import { normalizeAutomationRule } from '@/lib/automationRules';
import '@/styles/settings-quality.css';
import '@/styles/admin-reference-v3.css';
import '@/styles/reference-admin-fidelity.css';
import { BellRing, Settings2 } from 'lucide-react';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';

function ProductionRules({ toolsTarget }) {
  const queryClient = useQueryClient();
  const scope = getWorkspaceContext();
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const {
    data: rules = [],
    isError,
    isPending,
  } = useQuery({
    queryKey: [
      'automationRules',
      'all',
      scope?.accountId,
      scope?.id,
      scope?.generation,
    ],
    enabled: !!scope,
    queryFn: async () =>
      (
        await fetchCompleteAlertInput(() =>
          supabase.from('automation_rules').select('*', { count: 'exact' })
        )
      ).map(normalizeAutomationRule),
  });
  async function submit(payload) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (editing) {
        const update = Object.fromEntries(
          [
            'name',
            'metric',
            'operator',
            'threshold',
            'cell',
            'action',
            'occurrenceReason',
          ].map((key) => [key, payload[key]])
        );
        await base44.entities.AutomationRule.update(editing.id, update);
      } else await base44.entities.AutomationRule.create(payload);
      await queryClient.invalidateQueries({ queryKey: ['automationRules'] });
      setEditing(null);
      toast.success('Regra salva');
    } catch (err) {
      setError(err.message || 'Não foi possível salvar a regra.');
      throw err;
    } finally {
      setSaving(false);
    }
  }
  async function toggle(rule) {
    if (saving) return;
    setSaving(true);
    try {
      await base44.entities.AutomationRule.update(rule.id, {
        active: !rule.active,
      });
      await queryClient.invalidateQueries({ queryKey: ['automationRules'] });
    } catch (err) {
      toast.error(err.message || 'Não foi possível alterar a regra.');
    } finally {
      setSaving(false);
    }
  }
  if (!scope) return <p>Selecione um setor para configurar as automações.</p>;
  return (
    <div className="space-y-4">

      {isPending && <p role="status">Carregando automações…</p>}
      {(isError || error) && (
        <p role="alert" className="text-destructive">
          {error ||
            'Não foi possível carregar as automações. Atualize antes de alterar.'}
        </p>
      )}
      <div className="reference-rules-workspace"><section className="min-w-0" aria-label="Automações cadastradas">      <RuleList
        toolsTarget={toolsTarget}
        onNew={() => { setEditing(null); setFormKey(key => key + 1); }}
        rules={rules}
        busy={saving}
        onToggle={toggle}
        onEdit={setEditing}
      /></section><aside className="min-w-0 reference-rule-editor">      <RuleForm
        key={formKey}
        initialRule={editing}
        onSubmit={submit}
        saving={saving || isError || isPending}
        cells={scope.cells.map((c) => c.name)}
      />
      {editing && (
        <Button
          variant="outline"
          disabled={saving}
          onClick={() => setEditing(null)}
        >
          Cancelar edição
        </Button>
      )}
</aside></div>
            <p className="text-sm text-muted-foreground">
        As condições abaixo são avaliadas ao salvar um apontamento. A queda de
        eficiência compara apontamentos da mesma célula, dia, turno e unidade,
        com metas explícitas.
      </p>

    </div>
  );
}
export default function Automations({ standalone = false }) {
  const [toolsTarget, setToolsTarget] = useState(null);
  const scope = getWorkspaceContext();
  return (
    <div className={`reference-automations lf4-alert-page ${standalone ? "lf4-direct" : ""}`}>
      <header className="lf4-alert-header"><div><span>Configurações</span><h1>Alertas e automações</h1></div><div className="lf4-alert-tools" ref={setToolsTarget} /></header>
      <Tabs defaultValue="mes">
        <TabsList className="lf-reference-tabs h-auto flex-wrap">
          <TabsTrigger value="mes" className="gap-2"><BellRing className="h-4 w-4" />Alertas MES</TabsTrigger>
          <TabsTrigger value="production" className="gap-2"><Settings2 className="h-4 w-4" />
            Automações de apontamentos
          </TabsTrigger>
        </TabsList>
        <TabsContent value="mes" className="mt-5">
          <MesRuleSettings toolsTarget={toolsTarget} key={scope?.id} />
        </TabsContent>
        <TabsContent value="production" className="mt-5">
          <ProductionRules toolsTarget={toolsTarget} key={scope?.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
