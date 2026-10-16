import { expect, it } from 'vitest';
import { pieceMaterialAppearance, boardMaterialFinish } from './pieceMaterialAppearance.mjs';
it('preserva material completo e a cor explicitamente cadastrada',()=>{
 expect(pieceMaterialAppearance({material:'MDF OFF WHITE SUAVE 2F 2750X1850X18MM',color:'VERDE FLORESTA'})).toEqual({material:'MDF OFF WHITE SUAVE 2F 2750X1850X18MM',color:'VERDE FLORESTA',colorSource:'cadastro',cavaColor:''});
});
it('separa cor da cava e padrão literal do material',()=>{
 expect(pieceMaterialAppearance({material:'MDF GIANDUIA TRAMA 2F 2750X1840X18MM',color:'COR CAVA TITANIO TRAMA'})).toEqual({material:'MDF GIANDUIA TRAMA 2F 2750X1840X18MM',color:'GIANDUIA TRAMA',colorSource:'material',cavaColor:'TITANIO TRAMA'});
});
it.each(['0','0,0','',null,undefined])('não usa placeholder %s como cor',color=>{
 expect(pieceMaterialAppearance({material:'MDF BRANCO ARTICO TX 2F 2750X1840X15MM',color})).toMatchObject({color:'BRANCO ARTICO TX',colorSource:'material'});
});
it.each([
 ['M.D.P. BRANCO TX 2750X1840X15MM','BRANCO TX'],
 ['MDF CARV DIAN 2750X1850X18MM, DURATEX','CARV DIAN'],
 ['MDF OFF WHITE SUAVE/BCO 2750X1850X6MM','OFF WHITE SUAVE/BCO'],
 ['MDF CARV LIR 2F 2750X1850X06MM','CARV LIR'],
])('extrai apenas o texto do padrão em %s',(material,expected)=>expect(boardMaterialFinish(material)).toBe(expected));
it.each(['MDF 18mm','MDF','SOBRA MAO AMIGA 2F 2750X1840X18','madeira sem padrão',''])('não infere cor em descrição ambígua: %s',material=>{
 expect(pieceMaterialAppearance({material,color:'0'})).toMatchObject({color:'Não informada',colorSource:null});
});
