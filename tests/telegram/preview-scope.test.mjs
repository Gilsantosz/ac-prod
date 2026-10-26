import test from 'node:test';
import assert from 'node:assert/strict';
import { constrainReportPreview } from '../../supabase/functions/_shared/reportPreviewScope.mjs';

test('a narrower page selection is preserved without changing the chosen date',()=>{
 const schedule={shift_filter:['1º Turno','2º Turno'],cell_filter:['Corte','Embalagem']};
 assert.deepEqual(constrainReportPreview(schedule,{date:'2026-10-23',shifts:['2º Turno'],cells:['Embalagem']}),{date:'2026-10-23',shifts:['2º Turno'],cells:['Embalagem']});
 assert.deepEqual(schedule.cell_filter,['Corte','Embalagem']);
});
test('a sector-wide schedule keeps explicit page cells and expands only unselected filters',()=>{
 assert.deepEqual(constrainReportPreview({}, {cells:['Furação '],shifts:[]}),{cells:['Furação '],shifts:['1º Turno','2º Turno','3º Turno']});
});
test('empty intersections and malformed filters never collapse to unrestricted scope',()=>{
 const schedule={shift_filter:['2º Turno'],cell_filter:['Embalagem']};
 for(const filter of [{shifts:['1º Turno']},{cells:['Corte']}])assert.throws(()=>constrainReportPreview(schedule,filter),/REPORT_PREVIEW_SCOPE_EMPTY/);
 for(const filter of [{shifts:'2º Turno'},{cells:{}},{cells:[null]}])assert.throws(()=>constrainReportPreview(schedule,filter),/REPORT_PREVIEW_FILTER_INVALID/);
 assert.throws(()=>constrainReportPreview(schedule,{shifts:['Turno inexistente']}),/REPORT_SHIFT_INVALID/);
});
