import { supabase } from '@/lib/supabaseClient';
export * from '../../supabase/functions/_shared/productionReports/goalProgress.js';

const PAGE_SIZE = 1000;
/** Same authoritative history and calendar as the Panel. No copied entry targets,
 * no 1,000-row history cutoff, and a failed/denied query never means zero goals. */
export async function fetchGoalProgressContext(from, to, signal) {
  const paged = async build => {
    const rows = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      let query = build().range(offset, offset + PAGE_SIZE - 1);
      if (signal) query = query.abortSignal(signal);
      const { data, error } = await query;
      if (error) throw error;
      rows.push(...(data || []));
      if ((data || []).length < PAGE_SIZE) return rows;
    }
  };
  const [goals, calendar] = await Promise.all([
    paged(() => supabase.from('production_daily_goals')
      .select('id,date,shift,cell_name,metric_unit,target,capacity,updated_at')
      .lte('date', to).order('date').order('updated_at').order('id')),
    paged(() => supabase.from('workday_calendar')
      .select('id,date,cell,shift,is_workday,updated_at')
      .gte('date', from).lte('date', to).order('date').order('id')),
  ]);
  return { goals, calendar };
}

