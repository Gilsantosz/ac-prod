import { useCallback } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { fetchCompleteAlertInput } from '@/lib/alertDiagnosticInput';
import { base44 } from '@/lib/localDb';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { evaluateEntry, describeRule } from '@/lib/automationRules';

// Avalia uma entrada de produção contra as regras ativas e executa as ações
export function useAutomationRunner() {
  const queryClient = useQueryClient();

  const ruleQuery = {
    queryKey: ['automationRules'],
    queryFn: () => fetchCompleteAlertInput(() => supabase.from('automation_rules').select('*', { count: 'exact' }).eq('active', true)),
    staleTime: 30000,
  };
  useQuery(ruleQuery);

  const run = useCallback(async (entry) => {
    let rules;
    try {
      rules = await queryClient.fetchQuery(ruleQuery);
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
          metadata: { type: 'automation_rule' },
          rule_id: rule.id,
          message: `Regra "${rule.name}" disparada: ${describeRule(rule)} (valor: ${value})`,
          cell: entry.cell,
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