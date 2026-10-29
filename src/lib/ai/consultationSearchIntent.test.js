import { describe, expect, it } from 'vitest';
import { parseConsultationQuestion as parse, consultationIntentFromHistory, consultationSearchHref, isConsultationSearchHref, sanitizeConsultationSearch } from '../../../shared/consultationSearchIntent.mjs';

describe('gramática econômica de busca na consulta', () => {
  it.each([
    ['buscar lote geral 15955',{searchMode:'lot',searchText:'15955'}],
    ['lote 15955',{searchMode:'lot',searchText:'15955'}],
    ['liste pedido 000123',{searchMode:'order',searchText:'000123'}],
    ['consulte carga 0015955',{searchMode:'lot',searchText:'0015955'}],
    ['consultar pedido geral 15955',{searchMode:'lot',searchText:'15955'}],
    ['abra lote 15955',{searchMode:'lot',searchText:'15955'}],
    ['buscar pedido 000123',{searchMode:'order',searchText:'000123'}],
    ['mostre código de barras 00000002',{searchMode:'barcode',searchText:'00000002'}],
    ['consulte rastreabilidade 00000002',{searchMode:'barcode',searchText:'00000002'}],
    ['buscar usinagem lado A MOD.001',{searchMode:'barcode',searchText:'MOD.001'}],
    ['buscar usinagem B MOD.002',{searchMode:'barcode',searchText:'MOD.002'}],
    ['buscar usinagem A/B 000123',{searchMode:'barcode',searchText:'000123'}],
    ['buscar usinagem A e B N00123',{searchMode:'barcode',searchText:'N00123'}],
    ['buscar usinagem lados A/B MOD.001',{searchMode:'barcode',searchText:'MOD.001'}],
    ['programa de usinagem lado B N00123',{searchMode:'barcode',searchText:'N00123'}],
    ['buscar código de usinagem A/B',{searchMode:'barcode',searchText:'A/B'}],
    ['buscar item A/B',{searchMode:'barcode',searchText:'A/B'}],
    ['consulte programa MOD.003',{searchMode:'barcode',searchText:'MOD.003'}],
    ['localize item 000012',{searchMode:'barcode',searchText:'000012'}],
    ['localize item N00123',{searchMode:'barcode',searchText:'N00123'}],
    ['buscar pedido N1234',{searchMode:'order',searchText:'N1234'}],
    ['buscar pedido PO/N_00123',{searchMode:'order',searchText:'PO/N_00123'}],
    ['buscar item n_00123',{searchMode:'barcode',searchText:'n_00123'}],
    ['buscar pedido NO123',{searchMode:'order',searchText:'NO123'}],
    ['buscar item N-00123',{searchMode:'barcode',searchText:'N-00123'}],
    ['buscar pedido nº123',{searchMode:'order',searchText:'123'}],
    ['buscar pedido n.123',{searchMode:'order',searchText:'123'}],
    ['buscar pedido n 000123',{searchMode:'order',searchText:'000123'}],
    ['buscar pedido número123',{searchMode:'order',searchText:'123'}],
    ['buscar pedido Nº 000123',{searchMode:'order',searchText:'000123'}],
    ['buscar pedido n.º123',{searchMode:'order',searchText:'123'}],
    ['00000001',{searchMode:'barcode',searchText:'00000001'}],
  ])('preserva códigos como texto: %s', (question, request) => expect(parse(question).request).toEqual(request));
  it('combina abreviação de descrição e medidas com vírgula sem perder o alvo', () => {
    expect(parse('busque pra inf dir 500x150,75 no lote 15955').request).toEqual({searchMode:'lot',searchText:'15955',pieceSearch:'pra inf dir 500x150,75'});
  });
  it.each([['Tamburato','tamburato'],['Sorrento','sorrento'],['Pivotante','pivotante'],['Gallardos','gallardo'],['Maranello','maranello'],['Réguas','regua'],['PaiLeo','paileo'],['Painel Edi','painel_edi'],['Mão amiga','mao_amiga'],['marcenaria especial','joinery'],['maiores que 1200 mm','large'],['especiais','special']])('reconhece categoria %s', (label, category) => {
    expect(parse(`mostre peças ${label} no pedido 001234`).request).toMatchObject({searchMode:'order',searchText:'001234',category});
  });
  it.each([['pendentes','pending'],['não concluídas','pending'],['concluídas','completed'],['bloqueadas','blocked'],['dados a revisar','review']])('reconhece situação %s', (label, status) => expect(parse(`busque peças ${label} do lote 15955`).request.status).toBe(status));
  it('distingue população e a relação de faltantes do CSV', () => {
    expect(parse('buscar pedido 146702 reposições bloqueadas').request).toMatchObject({population:'replacement',status:'blocked'});
    expect(parse('buscar lote geral 15955 originais faltantes do CSV').request).toMatchObject({population:'original',view:'missing'});
  });
  it('pede identificação quando só recebeu filtros, e explica todas as formas de busca', () => {
    expect(parse('peças Sorrento com 450x96x15x96').requiresTarget).toBe(true);
    expect(parse('como posso buscar peças por medidas?').help).toBe(true);
    expect(parse('buscar pedido').requiresTarget).toBe(true);
    expect(parse(`buscar pedido ${'1'.repeat(90)}`).requiresTarget).toBe(true);
    expect(parse('buscar usinagem A/B').requiresTarget).toBe(true);
    expect(parse('buscar programa de usinagem A/B').requiresTarget).toBe(true);
  });
  it('mantém o contexto de busca sem usar números inventados pela resposta do modelo', () => {
    const history=[{role:'user',content:'buscar lote 15955'},{role:'assistant',content:'O pedido é 99999.'}];
    expect(consultationIntentFromHistory('agora só peças concluídas',history).request).toMatchObject({searchMode:'lot',searchText:'15955',status:'completed'});
    expect(parse('buscar lote 15926',{context:{kind:'general_lot',id:'11111111-1111-4111-8111-111111111111',status:'pending'}}).request).toEqual({searchMode:'lot',searchText:'15926',status:'pending'});
  });
  it.each(['exclua lote 15955','aplique o CSV faltantes do lote 15955','confirme lote 15955','gere relatório do lote 15955','envie relatório do pedido 123','agende relatório das peças','qual a produtividade hoje?','qual é o OEE?','cancelar férias','dar baixa na peça 00000001','encerre lote 15955'])('não captura gravações nem perguntas fora da consulta: %s', question => expect(parse(question)).toBeNull());
  it('limita e valida o contrato antes de gerar uma URL', () => {
    expect(sanitizeConsultationSearch({searchMode:'sql',searchText:'DROP',category:'unknown',status:'deleted',pieceSearch:'x'.repeat(181)})).toEqual({});
    expect(sanitizeConsultationSearch(null)).toEqual({});
    expect(consultationSearchHref({searchMode:'barcode',searchText:'00000001',view:'missing'})).toBe('/consulta-pedidos?searchMode=barcode&searchText=00000001&view=missing');
    expect(isConsultationSearchHref('/consulta-pedidos?searchMode=barcode&searchText=00000001')).toBe(true);
  });
  it.each(['javascript:alert(1)','//evil.example/consulta-pedidos','/consulta-pedidos-malicious?searchText=x','/consulta-pedidos?kind=piece&id=not-a-uuid','/consulta-pedidos?searchMode=barcode&searchText=a&delete=true','/consulta-pedidos?view=missing&view=all','/consulta-pedidos#delete'])('recusa enlaces não autorizados: %s', href => expect(isConsultationSearchHref(href)).toBe(false));
});
