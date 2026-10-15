import { useState, useMemo } from 'react';
import { base44 } from '@/lib/localDb';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useCells } from '@/hooks/useCells';
import { calendarMap, workdaysInMonth, dailyTargetFromMonthly, dailyDistributionFromMonthly } from '@/lib/workdays';
import MonthlyGoalForm from './MonthlyGoalForm';
import MonthlyGoalList from './MonthlyGoalList';
import WorkdayCalendarEditor from './WorkdayCalendarEditor';
import { usePageAccess } from '@/hooks/usePageAccess';

export default function MonthlyGoalsManager() {
  const { canEdit, guardMutation } = usePageAccess('/celulas-metas');
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [editingGoal, setEditingGoal] = useState(null);
  const { activeCells } = useCells();

  const { data: goals = [] } = useQuery({
    queryKey: ['monthlyGoals'],
    queryFn: () => base44.entities.MonthlyGoal.list('-month', 300),
    initialData: [],
  });

  const { data: calendar = [] } = useQuery({
    queryKey: ['workdayCalendar'],
    queryFn: () => base44.entities.WorkdayCalendar.list('-date', 500),
    initialData: [],
  });

  const map = useMemo(() => calendarMap(calendar), [calendar]);
  const workdays = (month) => workdaysInMonth(month, map);
  const dailyPreview = (monthly, month) => dailyTargetFromMonthly(monthly, month, map);
  const dailyDistribution = (monthly, month) => dailyDistributionFromMonthly(monthly, month, map);

  const createGoal = useMutation({
    mutationFn: guardMutation((payload) => base44.entities.MonthlyGoal.create(payload)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monthlyGoals'] });
      toast.success('Meta mensal salva');
    },
    onError: () => toast.error('Falha ao salvar meta'),
  });

  const removeGoal = useMutation({
    mutationFn: guardMutation((id) => base44.entities.MonthlyGoal.delete(id)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monthlyGoals'] });
      toast.success('Meta removida');
    },
  });

  const toggleDay = useMutation({
    mutationFn: guardMutation(async ({ date, isWorkday }) => {
      const existing = calendar.find((c) => c.date === date);
      if (existing) return base44.entities.WorkdayCalendar.update(existing.id, { isWorkday });
      return base44.entities.WorkdayCalendar.create({ date, isWorkday });
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workdayCalendar'] }),
    onError: () => toast.error('Falha ao atualizar calendário'),
  });

  const updateGoal = useMutation({
    mutationFn: guardMutation(({ id, payload }) => base44.entities.MonthlyGoal.update(id, payload)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monthlyGoals'] });
      toast.success('Meta mensal atualizada');
    },
    onError: () => toast.error('Falha ao atualizar meta'),
  });

  const handleSubmit = async ({ existingId, ...payload }) => {
    setSaving(true);
    if (existingId) {
      await updateGoal.mutateAsync({ id: existingId, payload });
    } else {
      await createGoal.mutateAsync(payload);
    }
    setEditingGoal(null);
    setSaving(false);
  };


  return (
    <div className="space-y-6">
      {canEdit ? <MonthlyGoalForm
        onSubmit={handleSubmit}
        saving={saving}
        cells={activeCells}
        workdays={workdays}
        dailyPreview={dailyPreview}
        dailyDistribution={dailyDistribution}
        goals={goals}
        editingGoal={editingGoal}
      /> : <p className="text-sm text-muted-foreground">Somente consulta. A edição de metas e calendário não está autorizada.</p>}

      <WorkdayCalendarEditor readOnly={!canEdit} entries={calendar} onToggle={(date, isWorkday) => toggleDay.mutate({ date, isWorkday })} />
      <MonthlyGoalList readOnly={!canEdit} goals={goals} onDelete={(id) => removeGoal.mutate(id)} onEdit={(g) => setEditingGoal(g)} dailyPreview={dailyPreview} />
    </div>
  );
}
