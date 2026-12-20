import { supabase } from '@/lib/supabaseClient';
import { isScheduled } from '@/lib/dashboardGoalAnalysis';

const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export const weekdayName = (date) => WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
export const brDate = (date) => String(date || '').split('-').reverse().join('/');

/**
 * O dia é útil para esta célula e turno? Mesma regra dos painéis: o calendário cadastrado
 * decide; sem cadastro, sábado e domingo não são dias úteis.
 */
export async function isWorkdayFor({ date, cell, shift }) {
  const { data, error } = await supabase.from('workday_calendar')
    .select('id,date,cell,shift,is_workday,updated_at').eq('date', date);
  if (error) throw error;
  return isScheduled(date, cell, shift, data || [], '');
}

/** Marca o dia como útil para a célula e o turno (o banco só aceita Gestor e Administrador). */
export async function markWorkdayFor({ date, cell, shift }) {
  const { error } = await supabase.from('workday_calendar').upsert(
    { date, cell, shift, is_workday: true, reason: 'Meta cadastrada para este dia' },
    { onConflict: 'date,cell,shift' },
  );
  if (error) throw error;
}

export const canMarkWorkday = (user) => ['admin', 'manager'].includes(user?.role);
