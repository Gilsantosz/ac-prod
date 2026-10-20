import { describe, expect, it } from 'vitest';
import { pcpRowIdentity, parsePcpDelimitedText } from './pcpImportIdentity.mjs';
const cells=(name,route='CORTAR-BORDEAR-USINAR')=>Object.assign(Array(33).fill(''),{11:name,12:'1',13:'0000123.USI',15:'0000123A',16:'0000123B',25:'15587',26:route,28:'143364'});
describe('Identidade PCP sem etiqueta física',()=>{
 it.each(['Paileo','régua paileo','painel','painel edi','regua painel','régua painel edi'])('mantém usinagem e roteiro separado da Marcenaria: %s',name=>{
  const row=pcpRowIdentity(cells(name),1);
  expect(row).toMatchObject({routedWithoutLabel:true,manualJoinery:false,physicalBarcode:'',pieceCode:'0000123.USI',machiningCode:'0000123A',machiningSideA:'0000123A',machiningSideB:'0000123B',errors:[]});
  expect(row.traceabilityCode).toMatch(/^PCP-SEM-ETIQUETA-/);
 });
 it('exige código N e roteiro AA; Y isolado é erro',()=>{
  const row=cells('Paileo',''); row[13]='';row[24]='09907876';
  expect(pcpRowIdentity(row,1).errors).toHaveLength(3);
 });
 it('separa duas peças com o mesmo programa de usinagem pela sequência física do arquivo',()=>{
  const a=cells('painel'),b=cells('painel');b[12]='2';
  expect(pcpRowIdentity(a,1).traceabilityCode).not.toBe(pcpRowIdentity(b,2).traceabilityCode);
 });
 it('preserva etiqueta com zeros e a regra manual dos demais produtos',()=>{
  const row=cells('painel');row[14]='09907876';
  expect(pcpRowIdentity(row,1)).toMatchObject({traceabilityCode:'09907876',routedWithoutLabel:false,manualJoinery:false});
  expect(pcpRowIdentity(cells('Tamburato'),1)).toMatchObject({manualJoinery:true,routedWithoutLabel:false});
 });
});

it('lê CSV entre aspas, ponto e vírgula interno e código com zeros',()=>{
 expect(parsePcpDelimitedText('PCP;"Painel; Edi";"0000123"\r\nPCP;"Peça ""especial""";001\n')).toEqual([['PCP','Painel; Edi','0000123'],['PCP','Peça "especial"','001']]);
 expect(parsePcpDelimitedText('PCP\tPaiLeo\t000123')).toEqual([['PCP','PaiLeo','000123']]);
 expect(()=>parsePcpDelimitedText('PCP;"aberto')).toThrow('aspas');
});

it('preserva a regra dos produtos especiais de Marcenaria mesmo quando o nome contém painel',()=>{
 for(const name of ['PAINEL GALLARDO ZERO','PAINEL MARANELLO','PAINEL SORRENTO']) expect(pcpRowIdentity(cells(name),1)).toMatchObject({manualJoinery:true,routedWithoutLabel:false});
 expect(pcpRowIdentity(cells('PAINEL EDI'),1).legacyTraceabilityCode).toBe('MARCENARIA-15587-143364-0000123-USI');
});
