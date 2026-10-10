import {afterEach, describe, expect, it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import ReportProductionDashboard from './ReportProductionDashboard';
afterEach(cleanup);
const row=(cell,unit,target,realized,entries=1)=>({id:`${cell}:${unit}`,cell,metric_unit:unit,unitLabel:unit==='pieces'?'peças':'metros',target,realized,entries,efficiencyTarget:entries?realized/target*100:null,differenceTarget:entries?realized-target:null});
const summary=()=>({byCell:[row('Corte','pieces',150,136),row('Embalagem','pieces',100,0,0),row('Bordo','meters',10,12)],totalsByUnit:[row('Total','pieces',250,136),row('Total','meters',10,12)]});
const metric=label=>document.querySelector(`[data-dashboard-metric="${label}"]`).textContent;
describe('interactive production report dashboard',()=>{
 it('uses the official brand and changes indicators and bars when unit and cell filters change',()=>{
  render(<ReportProductionDashboard summary={summary()} saved/>);
  expect(screen.getByAltText('Leo Madeiras')).toBeTruthy();expect(metric('Produzido no painel')).toBe('136');
  fireEvent.change(screen.getByLabelText('Célula do painel'),{target:{value:'Corte'}});expect(metric('Atingimento no painel')).toBe('90,7%');
  fireEvent.change(screen.getByLabelText('Unidade do painel'),{target:{value:'meters'}});expect(metric('Produzido no painel')).toBe('12');expect(metric('Meta no painel')).toBe('10');expect(metric('Atingimento no painel')).toBe('120%');
  expect(screen.queryByRole('button',{name:/Detalhes de Corte/})).toBeNull();expect(screen.getByRole('button',{name:'Detalhes de Bordo em metros'})).toBeTruthy();
 });
 it('filters only the comparative list and opens details without changing the frozen summary',()=>{
  const frozen=summary(),before=JSON.stringify(frozen);render(<ReportProductionDashboard summary={frozen} saved/>);
  fireEvent.change(screen.getByLabelText('Exibir comparativos'),{target:{value:'below'}});
  expect(screen.getByRole('button',{name:'Detalhes de Corte em peças'})).toBeTruthy();expect(screen.queryByRole('button',{name:/Detalhes de Embalagem/})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Detalhes de Corte em peças'}));expect(within(screen.getByRole('region',{name:'Detalhamento de Corte'})).getByText(/Saldo: -14/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Exibir comparativos'),{target:{value:'met'}});expect(screen.getByText('Nenhuma célula corresponde a este filtro.')).toBeTruthy();expect(metric('Produzido no painel')).toBe('136');expect(JSON.stringify(frozen)).toBe(before);
 });
 it('reacts to new canonical data and never plots absent physical measurements as zero',()=>{
  const data=summary(),view=render(<ReportProductionDashboard summary={data}/>);
  fireEvent.change(screen.getByLabelText('Célula do painel'),{target:{value:'Corte'}});
  const next=summary();next.byCell[0]=row('Corte','pieces',150,150);view.rerender(<ReportProductionDashboard summary={next}/>);
  expect(metric('Produzido no painel')).toBe('150');expect(metric('Atingimento no painel')).toBe('100%');expect(screen.getByRole('img',{name:'Barra de Corte: 100%, meta 100%'})).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Célula do painel'),{target:{value:'Embalagem'}});expect(metric('Produzido no painel')).toBe('—');expect(metric('Atingimento no painel')).toBe('—');expect(screen.queryByRole('img',{name:/Barra de Embalagem/})).toBeNull();
 });
 it('reflects the live parent unit and forgets cells absent from a new authorized dataset',()=>{
  const view=render(<ReportProductionDashboard summary={summary()} selectedUnit="pieces"/>);
  fireEvent.change(screen.getByLabelText('Célula do painel'),{target:{value:'Corte'}});
  view.rerender(<ReportProductionDashboard summary={summary()} selectedUnit="meters"/>);expect(metric('Produzido no painel')).toBe('12');expect(screen.getByLabelText('Célula do painel').value).toBe('');expect(screen.queryByRole('button',{name:/Detalhes de Corte/})).toBeNull();
 });
});
