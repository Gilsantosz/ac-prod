import { describe, it, expect, vi, beforeEach } from 'vitest';
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc } }));
import { buildProductionRankings, gamificationMonthRange, fetchGamificationProduction } from './gamificationProduction';
const group = (ids, quantity, props = {}) => ({ cell_key: 'corte', cell: 'Corte', unit: 'pieces', member_ids: ids, members: ids.map(id => ({ operator_id: id, name: id.toUpperCase() })), quantity, entry_count: 1, ...props });
const groups = [group(['a'],30),group(['a','b'],100),group(['b','a'],40),group(['a','b','c'],60),group([],20)];
beforeEach(() => rpc.mockReset());
describe('Produção por célula / operador / dupla / equipe', () => {
  it('conta produção coletiva uma vez na célula', () => {
    const r=buildProductionRankings(groups);
    expect(r.total).toBe(250); expect(r.sharedTotal).toBe(200); expect(r.unattributed).toBe(20);
    expect(r.rows).toHaveLength(1); expect(r.rows[0].quantity).toBe(250);
  });
  it('separa produção solo de participação rateada e conserva o total identificado', () => {
    const r=buildProductionRankings(groups,{mode:'operator'});
    expect(r.rows.map(row=>[row.label,row.solo,row.shared,row.quantity])).toEqual([['A',30,90,120],['B',0,90,90],['C',0,20,20]]);
    expect(r.rows.reduce((n,row)=>n+row.quantity,0)).toBe(r.total-r.unattributed);
  });
  it('reconhece a mesma dupla com ordem de login invertida', () => {
    const r=buildProductionRankings(groups,{mode:'duo'});
    expect(r.rows).toHaveLength(1); expect(r.rows[0].quantity).toBe(140);
    expect(r.rows[0].members.map(m=>m.operator_id)).toEqual(['a','b']);
  });
  it('equipes de três ou mais não disputam no ranking de duplas', () => {
    expect(buildProductionRankings(groups,{mode:'team'}).rows[0].quantity).toBe(60);
    expect(buildProductionRankings([group(['a','b','c','d'],80)],{mode:'team'}).rows).toHaveLength(1);
  });
  it('não mistura células nem unidades físicas', () => {
    const input=[...groups,group(['a'],12.75,{unit:'meters'}),group(['a'],900,{cell_key:'embalagem',cell:'Embalagem'})];
    expect(buildProductionRankings(input,{cell:'corte'}).total).toBe(250);
    expect(buildProductionRankings(input,{unit:'meters'}).total).toBe(12.75);
    const people=buildProductionRankings(input,{mode:'operator'}).rows;
    expect(people.filter(r=>r.label==='A')).toHaveLength(2);
  });
  it('não inventa pessoas para volume sem UUID e ignora números inválidos', () => {
    const r=buildProductionRankings([group([],23),group(['a'],'NaN')],{mode:'operator'});
    expect(r.rows).toEqual([]); expect(r.total).toBe(23);
  });
  it('divide uma peça entre três participantes sem arredondar o cálculo', () => {
    const r=buildProductionRankings([group(['a','b','c'],1)],{mode:'operator'});
    expect(r.rows[0].quantity).toBeCloseTo(1/3,12);
    expect(r.rows.reduce((n,row)=>n+row.quantity,0)).toBeCloseTo(1,12);
  });
  it('não trata um membro repetido no DTO como segunda pessoa', () => {
    const r=buildProductionRankings([group(['a','a'],10)],{mode:'operator'});
    expect(r.rows).toHaveLength(1); expect(r.rows[0].quantity).toBe(10);
  });
  it('preserva ajustes negativos no total em vez de multiplicar ou ocultar', () => {
    expect(buildProductionRankings([group(['a','b'],100),group(['b','a'],-5)],{mode:'duo'}).rows[0].quantity).toBe(95);
  });
  it('resolve limites exclusivos incluindo virada de ano', () => {
    expect(gamificationMonthRange('2026-12')).toEqual({from:'2026-12-01',to:'2027-01-01'});
    expect(gamificationMonthRange('2028-02')).toEqual({from:'2028-02-01',to:'2028-03-01'});
    expect(()=>gamificationMonthRange('2026-13')).toThrow('Mês inválido');
  });
  it('busca agregados do mês no servidor com cancelamento', async () => {
    const data={groups,attribution_policy:'equal_share_v1'};
    const request=Promise.resolve({data,error:null}); request.abortSignal=vi.fn().mockReturnValue(request); rpc.mockReturnValue(request);
    const signal=new AbortController().signal;
    expect(await fetchGamificationProduction('2026-09',signal)).toBe(data);
    expect(rpc).toHaveBeenCalledWith('get_gamification_production_v1',{p_from:'2026-09-01',p_to:'2026-10-01'});
    expect(request.abortSignal).toHaveBeenCalledWith(signal);
  });
  it('falha fechada em erro de autorização ou contrato inválido', async () => {
    rpc.mockResolvedValueOnce({error:{message:'Sem autorização'}}).mockResolvedValueOnce({data:{groups:[]}});
    await expect(fetchGamificationProduction('2026-09')).rejects.toThrow('Sem autorização');
    await expect(fetchGamificationProduction('2026-09')).rejects.toThrow('rankings foram bloqueados');
  });
});
