import { describe, it, expect } from 'vitest';
import { assessPlanningLoad } from './pcpPlanning';
const stations = [{ id:'a', cell_name:'Corte' },{ id:'b', cell_name:'Corte' }];
const task = (machineId,quantity,unit='pieces') => ({machineId,quantity,unit,shift:'1º Turno'});
describe('programação PCP da sessão',()=>{
 it('separa a carga entre datas',()=>{
  const loads=assessPlanningLoad([{...task('a',30),date:'2026-10-05'},{...task('a',40),date:'2026-10-06'}],stations,[]);
  expect(loads).toHaveLength(2);expect(loads.map(l=>l.quantity)).toEqual([30,40]);
 });
 it('não duplica capacidade da célula entre máquinas',()=>{
  const load=assessPlanningLoad([task('a',60),task('b',60)],stations,[{cell_name:'Corte',shift:'1º Turno',metric_unit:'pieces',capacity:100}]);
  expect(load).toHaveLength(1); expect(load[0]).toMatchObject({quantity:120,capacity:100,utilization:120,excess:20});
 });
 it('não converte unidades nem inventa capacidade ausente/ambígua',()=>{
  expect(assessPlanningLoad([task('a',20,'meters')],stations,[{cell_name:'Corte',shift:'1º Turno',metric_unit:'pieces',capacity:100}])[0].utilization).toBeNull();
 });
});
