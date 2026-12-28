import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { capacityLotRpc, fetchCapacityCalendar } from "@/lib/capacityEngineService";
import { absenceKinds, absentOperators } from "@/lib/capacitySimulation";

/**
 * Escala, ausentes e remanejamentos do turno, para o plano automático e a montagem do turno.
 * Com cap_shift_plan_v1 (planReady), vem do banco já recortada no dia e no turno; sem ela, vale a escala do
 * assistente e as ausências do calendário. O tipo da ausência (falta, atestado…) só vem do calendário do dia:
 * se ele não responder, a tela diz "ausência lançada" sem inventar o tipo.
 */
export function useShiftPlan({ board, setup, scopeKey, planReady = true }) {
  const { date, shift_code: shift } = board;
  const plan = useQuery({
    queryKey: ["capacity-engine", "shift-plan", ...scopeKey, date, shift],
    queryFn: ({ signal }) => capacityLotRpc("cap_shift_plan_v1", { p_date: date, p_shift_code: shift }, { signal }),
    enabled: planReady, staleTime: 15000, retry: false,
  });
  // Mesma consulta da simulação de pessoas: abrir um depois do outro não consulta de novo.
  const calendar = useQuery({
    queryKey: ["capacity-engine", "simulation-absences", ...scopeKey, date],
    queryFn: ({ signal }) => fetchCapacityCalendar({ from: date, to: date, signal }),
    staleTime: 30000, retry: false,
  });
  const template = setup?.shift_templates?.find((item) => item.code === shift);
  const range = { absences: calendar.data?.absences ?? [], template, date, timeZone: calendar.data?.timezone };
  const kinds = useMemo(() => absenceKinds(range), [calendar.data, template, date]);
  const data = useMemo(() => {
    if (planReady) return plan.data ? {
      staffing: (plan.data.staffing ?? []).map((row) => ({ ...row, shift_code: shift, valid_from: date })),
      moves: plan.data.moves ?? [], absent: new Set(plan.data.absent ?? []),
    } : null;
    if (calendar.isLoading) return null;
    return { staffing: setup?.staffing ?? [], moves: [], absent: absentOperators(range) };
  }, [planReady, plan.data, calendar.data, calendar.isLoading, setup, shift, date]);
  return { data, kinds, isLoading: planReady ? plan.isLoading : calendar.isLoading, error: planReady ? plan.error : null, calendarError: calendar.error };
}
