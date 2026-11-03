import { generateVacationPlan, vacationProductionPrerequisites } from './peopleVacationAutoPlanner';
import { prepareVacationProductionImpact, evaluateVacationProductionImpact } from './peopleVacationProductionImpact';

self.onmessage=event=>{
  const {requestId,params,production}=event.data;
  try {
    const pending=vacationProductionPrerequisites(params,production);
    const prepared=pending.length?null:prepareVacationProductionImpact({...production,data:params.data,filters:{from:params.from,to:params.to,cells:params.cells,shifts:params.shifts},today:params.today});
    const result=generateVacationPlan({...params,
      ...(prepared?{evaluateCandidate:candidate=>evaluateVacationProductionImpact(prepared,candidate),productionCandidateLimit:8}:{}),
      onProgress:progress=>self.postMessage({requestId,progress}),
    });
    if(pending.length)result.suggestions=result.suggestions.map(row=>({...row,production_ranked:false,production_candidates:0,production_pending:pending}));
    self.postMessage({requestId,result});
  } catch(error) { self.postMessage({requestId,error:error.message||'Não foi possível preparar as sugestões.'}); }
};
