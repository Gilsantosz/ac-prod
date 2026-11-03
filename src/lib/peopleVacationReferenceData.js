import { registeredPeopleTeam } from './peopleRegisteredTeam';
import { buildPeopleControlImpact } from './peopleControlImpact';

// A registered team alone does not establish the minimum operational coverage.
// Classify only with a validated minimum for every affected cell and shift.
export function vacationCoverage(data, vacation, filters = {}) {
  const from=vacation.start_date,to=vacation.end_date;
  if (!from || !to || ['cancelled','rejected'].includes(vacation.status)) return { status:'pending', reason:'Registro cancelado ou período não informado.' };
  const team=registeredPeopleTeam(data,{...filters,from,to});
  const person=team.find(item=>item.id===vacation.employee_id);
  if (!person || person.cell_name==='A definir' || person.shift==='A definir') return {status:'pending',reason:'Célula ou turno a conferir.'};
  let pending=false,conflict=false;
  for(const cell of person.cell_name.split(', ')) for(const shift of person.shift.split(', ')) {
    const models=(data.capacity_models||[]).filter(model=>model.validation_status==='validated'&&(model.cell_name===cell||data.cells?.some(item=>item.id===model.cell_id&&item.name===cell))&&String(model.shift||'').match(/[123]/)?.[0]===String(shift).match(/[123]/)?.[0]&&model.valid_from<=from&&(!model.valid_until||model.valid_until>=to));
    if(!models.length||models.some(model=>model.machine_id||model.product_family||!Number.isFinite(Number(model.min_staff))||Number(model.min_staff)<1)){pending=true;continue;}
    const minimum=Math.max(...models.map(model=>Number(model.min_staff)));
    const impact=buildPeopleControlImpact(data,{from,to,cells:[cell],shifts:[shift]});
    if(!impact.days.length){pending=true;continue;}
    const ids=new Set(impact.team.map(item=>item.id));
    for(const day of impact.days){
      const schedules=(data.schedules||[]).filter(row=>row.work_date===day.date&&ids.has(row.employee_id)&&(row.cell_name===cell||data.cells?.some(item=>item.id===row.cell_id&&item.name===cell))&&String(row.shift||'').match(/[123]/)?.[0]===String(shift).match(/[123]/)?.[0]);
      const actual=new Set(schedules.map(row=>row.employee_id));
      const intervals=new Set(schedules.map(row=>`${row.starts_at}/${row.ends_at}`));
      // Without complete coincident schedules, headcount is not proof of coverage.
      if(actual.size!==ids.size||!actual.size||intervals.size!==1||schedules.some(row=>!Number.isFinite(Date.parse(row.starts_at))||!Number.isFinite(Date.parse(row.ends_at))||row.ends_at<=row.starts_at)){pending=true;continue;}
      const start=Date.parse(schedules[0].starts_at),end=Date.parse(schedules[0].ends_at);
      const unresolvedAbsence=(data.absences||[]).some(row=>{
        if(!ids.has(row.employee_id)||!['confirmed','closed','open'].includes(row.status))return false;
        if(row.source==='manual_daily_report')return row.started_on<=day.date&&(!row.ended_on||row.ended_on>day.date)&&(row.interval_basis!=='work_date'||row.cell_name!==cell||String(row.shift||'').match(/[123]/)?.[0]!==String(shift).match(/[123]/)?.[0]);
        // Timed HR intervals require the capacity engine's interval union. Do not
        // classify them through this inexpensive daily planning summary.
        return Date.parse(row.starts_at)<end&&(!row.ends_at||Date.parse(row.ends_at)>start);
      });
      if(unresolvedAbsence){pending=true;continue;}
      if(day.projected_people<minimum)conflict=true;
    }
  }
  return conflict?{status:'conflict',reason:'Cobertura abaixo do mínimo cadastrado.'}:pending?{status:'pending',reason:'Jornadas, horários individuais ou mínimo de cobertura a conferir.'}:{status:'clear',reason:'Cobertura atende ao mínimo cadastrado.'};
}

export function vacationCoverageCounts(data, vacations, filters) {
  const statuses=vacations.map(row=>vacationCoverage(data,row,filters).status);
  return {clear:statuses.filter(value=>value==='clear').length,conflict:statuses.filter(value=>value==='conflict').length,pending:statuses.filter(value=>value==='pending').length};
}
