import { useCallback } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { fetchCompleteAlertInput } from '@/lib/alertDiagnosticInput';
import { base44 } from '@/lib/localDb';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { evaluateEntry, describeRule, normalizeAutomationRule } from '@/lib/automationRules';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export async function previousAutomationEfficiency(entry) {
  if (!entry.id || !entry.created_at || entry.client_event_id || !(Number(entry.target) > 0)) return null;
  const unit = entry.metric_unit || 'pieces';
  let query = supabase.from('production_entries').select('id,produced,target')
    .eq('date', entry.date).eq('cell', entry.cell).eq('shift', entry.shift)
    .is('client_event_id', null).lt('created_at', entry.created_at).gt('target', 0)
    .or('approval_status.eq.valid,approval_status.is.null');
  query = query.eq('metric_unit', unit);
  const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data && Number(data.target) > 0 ? Number(data.produced) / Number(data.target) * 100 : null;
}

// Avalia uma entrada de produção contra as regras ativas e executa as ações
export function useAutomationRunner() {
  const queryClient = useQueryClient();

  const ruleQuery = {
    queryKey: ['automationRules', 'active', getWorkspaceContext()?.accountId, getWorkspaceContext()?.id, getWorkspaceContext()?.generation],
    queryFn: () => fetchCompleteAlertInput(() => supabase.from('automation_rules').select('*', { count: 'exact' }).eq('active', true)),
    staleTime: 30000,
  };
  useQuery(ruleQuery);

  const run = useCallback(async (entry) => {
    const captured = getWorkspaceContext();
    let rules;
    try {
      rules = (await queryClient.fetchQuery(ruleQuery)).map(normalizeAutomationRule);
      if (rules.some(rule => rule.metric === 'efficiency_drop')) {
        const previousEfficiency = await previousAutomationEfficiency(entry);
        entry = { ...entry, previousEfficiency };
      }
      if (getWorkspaceContext() !== captured) throw workspaceError();
    } catch {
      toast.error('Produção salva, mas não foi possível verificar as regras de alerta. Confira a conexão.');
      return;
    }
    const matches = evaluateEntry(rules, entry);
    if (!matches.length) return;

    for (const { rule, value } of matches) {
      if (rule.action === 'alert') {
        toast.warning(`⚙️ Regra "${rule.name}" disparada`, {
          description: `${describeRule(rule)} (valor: ${value})`,
          duration: 7000,
        });

        // Registrar o alerta no banco de dados para visualização e resolução em tempo real
        await base44.entities.AlertLog.create({
          source: 'automation',
          ...(entry.id && { signature: `automation_rule:${rule.id}:${entry.id}` }),
          metadata: { type: 'automation_rule', entry_id: entry.id, date: entry.date, shift: entry.shift,
            metric: rule.metric, value, previous_efficiency: entry.previousEfficiency, metric_unit: entry.metric_unit },
          rule_id: rule.id,
          message: `Regra "${rule.name}" disparada: ${describeRule(rule)} (valor: ${value})`,
          cell: entry.cell,
          severity: 'warning',
          resolved: false,
        }).catch((err) => {
          toast.error('A regra disparou, mas o alerta não foi salvo. Atualize e confira a conexão.');
          console.error('[Automation Runner] Falha ao registrar AlertLog:', err);
        });
      } else if (rule.action === 'log_occurrence') {
        await base44.entities.Occurrence.create({
          date: entry.date,
          shift: entry.shift,
          cell: entry.cell,
          reason: rule.occurrenceReason || 'Outros',
          downtime: Number(entry.downtime) || 0,
          operator: entry.operator || '',
          notes: `Registro automático pela regra "${rule.name}" (${describeRule(rule)}, valor: ${value}).`,
        });
        toast.info(`📋 Ocorrência registrada automaticamente — ${rule.name}`);
      }
    }
    for (const key of ['occurrences', 'all-alerts-list', 'unresolved-alerts-list']) queryClient.invalidateQueries({ queryKey: [key] });
  }, [queryClient]);

  return { run };
}
