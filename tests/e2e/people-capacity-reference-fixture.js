import { peopleAdminDesignFixture } from './people-admin-design-fixture';
import { LSM, PCP_MACHINE } from './pcp-fixture';

export const CAPACITY_REFERENCE_QUERY = 'from=2026-11-02&to=2026-11-08';
export async function capacityReferenceFixture(page, theme) {
  const fixture = await peopleAdminDesignFixture(page, theme);
  const {cells} = fixture;
  const employees = Array.from({length:12},(_,i)=>({id:`capacity-person-${i}`,name:`Colaborador sintético ${i+1}`,corporate_id:`QA-${i+1}`,active:i<11,revision:1}));
  const employments = employees.map((person,i)=>({id:`employment-${i}`,employee_id:person.id,status:'active',admission_date:'2024-01-01'}));
  const allocations = employees.map((person,i)=>({id:`allocation-${i}`,employee_id:person.id,employment_id:employments[i].id,
    cell_id:cells[i%3].id,cell_name:cells[i%3].name,shift:'1º Turno',valid_from:'2026-01-01',machine_id:i%3===0?PCP_MACHINE:null,revision:1}));
  const schedules = allocations.filter((_,i)=>i<11).flatMap((allocation,i)=>Array.from({length:7},(_,offset)=>{
    const date=`2026-11-${String(offset+2).padStart(2,'0')}`;
    return {id:`schedule-${i}-${offset}`,employee_id:allocation.employee_id,employment_id:allocation.employment_id,allocation_id:allocation.id,
      cell_id:allocation.cell_id,cell_name:allocation.cell_name,shift:allocation.shift,work_date:date,starts_at:`${date}T09:00:00Z`,ends_at:`${date}T17:00:00Z`,break_intervals:[],revision:1};
  }));
  const goals = cells.map((cell,i)=>({id:`goal-${i}`,date:'2026-01-01',cell_name:cell.name,shift:'1º Turno',metric_unit:i===1?'meters':'pieces',target:230,capacity:320,updated_at:'2026-01-01T12:00:00Z'}));
  const snapshot = {sector_id:LSM,complete:true,revision:7,updated_at:'2026-11-02T12:00:00Z',timezone:'America/Sao_Paulo',
    config:{pilot_enabled:true,planning_controls_enabled:true},permissions:{view_capacity:true,manage_hr_records:true,manage_schedules:true,manage_vacations:true,approve_vacations:true},
    employees,employments,allocations:allocations.filter((_,index)=>employees[index].active),schedules,cells,employers:[],calendars:[],skills:[],employee_skills:[],vacation_periods:[],
    vacations:[{id:'vacation-approved',employee_id:employees[0].id,employment_id:employments[0].id,start_date:'2026-11-03',end_date:'2026-11-05',status:'approved',revision:1},
      {id:'vacation-draft',employee_id:employees[1].id,employment_id:employments[1].id,start_date:'2026-11-04',end_date:'2026-11-08',status:'draft',revision:1}],
    absences:[],capacity_models:cells.map((cell,i)=>({id:`model-${i}`,cell_id:cell.id,cell_name:cell.name,shift:'1º Turno',machine_id:i===0?PCP_MACHINE:null,
      metric_unit:i===1?'meters':'pieces',model_type:'linear',rate_per_labor_hour:10,min_staff:1,nominal_capacity:320,required_skill_ids:[],
      calibration_source:'Estudo sintético',calibration_sample:5,calibration_date:'2026-10-30',valid_from:'2026-01-01',validation_status:'validated',revision:1,updated_at:'2026-10-30T12:00:00Z'})),
    scenarios:[],operators:[],profiles:[]};
  await page.route('**/rest/v1/**',async route=>{
    const url=new URL(route.request().url()),name=url.pathname.split('/').pop();
    const json=body=>route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
    if(['get_hr_workspace_v1','get_people_control_workspace_v1'].includes(name))return json(snapshot);
    if(name==='production_daily_goals')return json(Number(url.searchParams.get('offset'))>0?[]:goals);
    if(name==='production_entries')return json(Number(url.searchParams.get('offset'))>0?[]:cells.map((cell,i)=>({id:`observation-${i}`,date:'2026-10-20',cell:cell.name,shift:'1º Turno',machine_id:i===0?PCP_MACHINE:null,
      metric_unit:i===1?'meters':'pieces',produced:200,pieces_quantity:i===1?null:200,edge_meters:i===1?200:null,updated_at:'2026-10-20T18:00:00Z'})));
    return route.fallback();
  });
  return {...fixture,snapshot};
}
