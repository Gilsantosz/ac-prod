// Capacity never reads saved scenario results, employment documents, imports or
// audit payloads. Keep those out of the synchronous structured clone to Worker.
// Row arrays are retained by reference; only the small root DTO is projected.
export function peopleCapacityAnalysisInput(data) {
  if (!data) return undefined;
  const { sector_id, timezone, updated_at, permissions, cells, employees, allocations,
    schedules, vacations, absences, capacity_models, employee_skills, goalContext, goalError } = data;
  return { sector_id, timezone, updated_at, permissions, cells, employees, allocations,
    schedules, vacations, absences, capacity_models, employee_skills, goalContext, goalError };
}
