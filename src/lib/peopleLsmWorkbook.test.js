import { describe, it, expect } from 'vitest';
import { normalizeLsmWorkbook, lsmDate } from './peopleLsmWorkbook';
const fixture = () => ({ version:6, sha256:'a'.repeat(64),date1904:false,sheets:[
  { name:'Cadastro',matrix:[['Matrícula','Colaborador','Data de Admissão','Setor','Célula','Turno','Status'],[123,'Pessoa sintética',45000,'Produção','Corte','Turno 1','Ativo']] },
  { name:'Lançamentos',matrix:[['ID','Matrícula','Data de Saída','Data de Retorno','Dias','Situação'],['a',123,45001,45015,14,'Concluída'],['alias',123,45001,45015,14,'Concluída']] },
  { name:'Planejamento_Anual',matrix:[['Title'],['Matrícula','Data efetiva','Retorno','Dias escolhidos','Decisão'],[123,null,null,14,'PENDENTE']] },
  { name:'PA_Scripts',matrix:[['Script'],['=DO_NOT_EXECUTE()']] },
] });
describe('full cached LSM workbook', () => {
  it('archives every sheet and deduplicates permanent events without double-counting days', () => {
    const result=normalizeLsmWorkbook(fixture()); expect(result.archive).toHaveLength(4); expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({days:14,status:'completed',source_ids:['a','alias'],end_date:lsmDate(45014)});
  });
  it('retains an undated plan without inventing a date or omitting it', () => expect(normalizeLsmWorkbook(fixture()).plans[0]).toMatchObject({start_date:null,end_date:null,days:14}));
  it('refuses inconsistent return dates, unknown statuses and duplicate corporate identities', () => {
    let w=fixture(); w.sheets[1].matrix[1][4]=13; expect(()=>normalizeLsmWorkbook(w)).toThrow(/inválido/);
    w=fixture(); w.sheets[1].matrix[1][5]='unknown'; expect(()=>normalizeLsmWorkbook(w)).toThrow(/desconhecida/);
    w=fixture(); w.sheets[0].matrix.push(w.sheets[0].matrix[1]); expect(()=>normalizeLsmWorkbook(w)).toThrow(/duplicadas/);
  });
  it('keeps scripts as archived strings and rejects the wrong Excel epoch', () => {
    expect(normalizeLsmWorkbook(fixture()).archive[3].matrix[1][0]).toBe('=DO_NOT_EXECUTE()');
    expect(()=>normalizeLsmWorkbook({...fixture(),date1904:true})).toThrow(/incompatível/);
    expect(lsmDate('=TODAY()')).toBeNull();
  });
});
