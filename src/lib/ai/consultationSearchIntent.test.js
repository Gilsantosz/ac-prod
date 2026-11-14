import { describe, expect, it } from 'vitest';
import { parseConsultationQuestion as parse, consultationIntentFromHistory, consultationNavigationAnswer, consultationSearchHref, isConsultationSearchHref, sanitizeConsultationSearch } from '../../../shared/consultationSearchIntent.mjs';
import { matchesPieceMeasureSequence, parsePieceMeasureSearch, splitPieceSearchQuery } from '../pieceMeasureSearch.mjs';

describe('gramática econômica de busca na consulta', () => {
  it.each([
    ['buscar lote geral 15955',{searchMode:'lot',searchText:'15955'}],
    ['lote 15955',{searchMode:'lot',searchText:'15955'}],
    ['liste pedido 000123',{searchMode:'order',searchText:'000123'}],
    ['consulte carga 0015955',{searchMode:'lot',searchText:'0015955'}],
    ['consultar pedido geral 15955',{searchMode:'lot',searchText:'15955'}],
    ['abra lote 15955',{searchMode:'lot',searchText:'15955'}],
    ['buscar pedido 000123',{searchMode:'order',searchText:'000123'}],
    ['pedido149567',{searchMode:'order',searchText:'149567'}],
    ['lote0015955',{searchMode:'lot',searchText:'0015955'}],
    ['códigoN00123',{searchMode:'barcode',searchText:'N00123'}],
    ['codigo00000002',{searchMode:'barcode',searchText:'00000002'}],
    ['pedido geral15955',{searchMode:'lot',searchText:'15955'}],
    ['lote geral15955',{searchMode:'lot',searchText:'15955'}],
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
    expect(parse('busque pra inf dir 500x150,75 no lote 15955').request).toEqual({searchMode:'lot',searchText:'15955',pieceSearch:'pra inf dir 500x150.75mm'});
  });
  it.each([
    ['buscar painel com medida2600x120 no pedido149567','painel 2600x120mm'],
    ['buscar painel com medidas de 2600 mm x 120 mm no pedido149567','painel 2600x120mm'],
    ['pra inf dir medida2600x120 no pedido149567','pra inf dir 2600x120mm'],
    ['Me mostre o painel de2600x120 do pedido149567','painel 2600x120mm'],
  ])('separa o rótulo da medida da descrição: %s', (question,pieceSearch) => {
    expect(parse(question).request).toEqual({searchMode:'order',searchText:'149567',pieceSearch});
  });
  it.each([
    ['medida2600x120','2600x120mm'],
    ['2600x120','2600x120mm'],
    ['medidas: 2600 X 120','2600x120mm'],
    ['2600 mm × 120 mm','2600x120mm'],
    ['dimensões 2600mmx120mm','2600x120mm'],
    ['medida 2600,5 mm x 120,25 mm','2600.5x120.25mm'],
    ['2600.5x120.25','2600.5x120.25mm'],
    ['450 x 96 x 15 x 96 mm','450x96x15x96mm'],
    ['0002600 x 00120','2600x120mm'],
    ['filtro2600 por120','2600x120mm'],
    ['medida 2600 por 120 mm','2600x120mm'],
  ])('fecha as dimensões completas em mm: %s', (question,pieceSearch) => {
    const intent=parse(question);
    expect(intent.request).toEqual({pieceSearch});
    expect(intent.requiresTarget).toBe(true);
    expect(parsePieceMeasureSearch(pieceSearch).prefix).toBeNull();
  });
  it('o filtro de IA usa a comparação exata da consulta, sem 120 corresponder a 1200', () => {
    const intent=parse('pra inf 2600 mm x 120 mm do pedido149567');
    const {measureSearch,descriptionSearch}=splitPieceSearchQuery(intent.request.pieceSearch);
    const measure=parsePieceMeasureSearch(measureSearch);
    expect(descriptionSearch).toBe('pra inf');
    expect(matchesPieceMeasureSequence([2600,120],measure)).toBe(true);
    expect(matchesPieceMeasureSequence([2600,1200],measure)).toBe(false);
    expect(isConsultationSearchHref(consultationSearchHref(intent.request))).toBe(true);
  });
  it.each(['2600x1200abc','medida2600x1200abc','2600x120,5,2','medida2600x0','2600x120x','2600x120 x'])('pede esclarecimento sem extrair uma medida parcial de um token inválido: %s', question => {
    const intent=parse(question,{context:{searchMode:'order',searchText:'149567',pieceSearch:'500x96mm',status:'blocked'}});
    expect(intent.clarification).toContain('inválida');
    expect(intent.request).toEqual({searchMode:'order',searchText:'149567'});
    expect(consultationNavigationAnswer(intent)).toMatchObject({content:intent.clarification,actions:[]});
  });
  it('não descarta silenciosamente uma medida inválida ao receber outro alvo', () => {
    const intent=parse('pedido146740 medida2600x1200abc',{context:{searchMode:'order',searchText:'149567',pieceSearch:'500x96mm'}});
    expect(intent.clarification).toContain('inválida');
    expect(intent.request).toEqual({searchMode:'order',searchText:'146740'});
    expect(intent.filters).toEqual({});
  });
  it('aceita por como separador somente com rótulo e nunca converte por cento em medida', () => {
    expect(parse('filtro2600 por120 pedido149567').request).toEqual({searchMode:'order',searchText:'149567',pieceSearch:'2600x120mm'});
    expect(parse('100 por cento do pedido149567')).toBeNull();
  });
  it('mantém um SKU explícito que parece medida sem fabricar um filtro dimensional', () => {
    expect(parse('buscar item 2600x120').request).toEqual({searchMode:'barcode',searchText:'2600x120'});
    expect(parse('código 2600x120').request).toEqual({searchMode:'barcode',searchText:'2600x120'});
  });
  it.each([['Tamburato','tamburato'],['Sorrento','sorrento'],['Pivotante','pivotante'],['Gallardos','gallardo'],['Maranello','maranello'],['Réguas','regua'],['PaiLeo','paileo'],['Painel Edi','painel_edi'],['painéis editáveis','painel_edi'],['painel PaiLeo edit','painel_edi'],['PaiLeo editável','painel_edi'],['PaiLeo ripado','paileo'],['Mão amiga','mao_amiga'],['marcenaria especial','joinery'],['maiores que 1200 mm','large'],['especiais','special']])('reconhece categoria %s', (label, category) => {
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
  it.each([
    ['medida2600x120','pedido149567'],
    ['pedido149567','medida2600x120'],
  ])('compõe o alvo e o filtro nas duas ordens: %s -> %s', (previous,current) => {
    const intent=consultationIntentFromHistory(current,[{role:'user',content:previous},{role:'assistant',content:'Nenhum registro autorizado encontrado para 99999.'}]);
    expect(intent.request).toEqual({searchMode:'order',searchText:'149567',pieceSearch:'2600x120mm'});
    expect(intent.requiresTarget).toBe(false);
    expect(parse(current,{context:parse(previous).request}).request).toEqual(intent.request);
  });
  it('acumula filtros antes e depois do alvo sem depender de uma palavra de contexto', () => {
    const history=[
      {role:'user',content:'medida2600x120'},
      {role:'assistant',content:'Informe o lote ou pedido.'},
      {role:'user',content:'peças bloqueadas'},
      {role:'user',content:'pedido000149567'},
    ];
    expect(consultationIntentFromHistory('reposições',history).request).toEqual({searchMode:'order',searchText:'000149567',pieceSearch:'2600x120mm',status:'blocked',population:'replacement'});
  });
  it('mantém a medida ao acrescentar uma descrição depois do alvo', () => {
    const history=[{role:'user',content:'medida2600x120'},{role:'user',content:'pedido123'}];
    expect(consultationIntentFromHistory('painel',history).request).toEqual({searchMode:'order',searchText:'123',pieceSearch:'painel 2600x120mm'});
  });
  it('mantém a descrição ao trocar somente a medida', () => {
    const history=[{role:'user',content:'pedido123 painel 2600x120'},{role:'user',content:'peças bloqueadas'}];
    expect(consultationIntentFromHistory('medida500x96,5',history).request).toEqual({searchMode:'order',searchText:'123',pieceSearch:'painel 500x96.5mm',status:'blocked'});
  });
  it('acumula descrição e medida recebidas em turnos distintos antes do alvo', () => {
    expect(consultationIntentFromHistory('pedido00123',[{role:'user',content:'descrição lam anti branca'},{role:'user',content:'medida2600x120'}]).request).toEqual({searchMode:'order',searchText:'00123',pieceSearch:'lam anti branca 2600x120mm'});
  });
  it.each(['troque a descrição para lam anti branca','mude descrição por lam anti branca','descrição: "lam anti branca"'])('substitui os termos da descrição e mantém a medida: %s', question => {
    expect(parse(question,{context:{searchMode:'order',searchText:'000123',pieceSearch:'pra inf dir 2600x120mm'}}).request).toEqual({searchMode:'order',searchText:'000123',pieceSearch:'lam anti branca 2600x120mm'});
  });
  it.each([
    ['pedido00123, na verdade pedido00456','order','00456'],
    ['pedido149567, depois lote0015955','lot','0015955'],
    ['códigoN00123, corrigindo pedido00042','order','00042'],
    ['lote15955, códigoPO/N_00123','barcode','PO/N_00123'],
    ['pedido00042, códigoN00123, lote0015955','lot','0015955'],
  ])('o último alvo explícito vence: %s', (question,searchMode,searchText) => {
    expect(parse(question,{context:{searchMode:'order',searchText:'OLD123',pieceSearch:'2600x120mm'}}).request).toEqual({searchMode,searchText,pieceSearch:'2600x120mm'});
  });
  it.each([['order','00000456'],['lot','0015955'],['barcode','PO/N_00123']])('um código isolado segue somente o modo anterior conhecido: %s', (searchMode,searchText) => {
    expect(parse(searchText,{context:{searchMode,searchText:'OLD123'}}).request).toEqual({searchMode,searchText});
  });
  it.each(['qual a produtividade hoje?','qual a produtividade do pedido8888?','qual a produtividade das peças do pedido8888?','qual o OEE das peças do lote8888?','mostre a capacidade das peças do pedido8888','vamos conversar sobre liderança','qual a base de dados usada?'])('assunto alheio interrompe o histórico de consulta: %s', unrelated => {
    const history=[{role:'user',content:'pedido149567 medida2600x120'},{role:'user',content:unrelated},{role:'assistant',content:'O pedido é 99999.'}];
    expect(parse(unrelated,{context:{searchMode:'order',searchText:'149567'}})).toBeNull();
    const intent=consultationIntentFromHistory('medida500x96',history);
    expect(intent.request).toEqual({pieceSearch:'500x96mm'});
    expect(intent.requiresTarget).toBe(true);
  });
  it.each(['outra busca','nova consulta','buscar em outro lote','quero outro pedido','começar de novo'])('uma nova busca limpa o alvo e os filtros anteriores: %s', question => {
    const context={searchMode:'order',searchText:'149567',pieceSearch:'2600x120mm',status:'blocked'};
    expect(parse(question,{context}).request).toEqual({});
    expect(parse(question,{context}).requiresTarget).toBe(true);
    expect(consultationIntentFromHistory('pedido00042',[{role:'user',content:'pedido149567 medida2600x120'},{role:'user',content:question}]).request).toEqual({searchMode:'order',searchText:'00042'});
  });
  it('uma nova busca com alvo explícito aplica somente os novos filtros', () => {
    expect(parse('outra busca: pedido00042 medida500x96',{context:{searchMode:'order',searchText:'149567',pieceSearch:'2600x120mm',status:'blocked'}}).request).toEqual({searchMode:'order',searchText:'00042',pieceSearch:'500x96mm'});
  });
  it('não troca silenciosamente um pedido por um lote cujo código não foi informado', () => {
    const intent=parse('buscar lote',{context:{searchMode:'order',searchText:'149567',status:'pending'}});
    expect(intent.request).toEqual({});
    expect(intent.requiresTarget).toBe(true);
  });
  it.each(['Qual a situação do pedido149567?','Qual é a medida do pedido149567?','Qual o status do pedido149567?'])('encaminha a pergunta de consulta com alvo explícito: %s', question => {
    expect(parse(question).request).toEqual({searchMode:'order',searchText:'149567'});
  });
  it.each(['peças não bloqueadas do pedido146740','não quero reposições no pedido146740','sem Sorrento no pedido146740','sem peças originais do pedido146740'])('esclarece a negação em vez de inverter o pedido: %s', question => {
    const intent=parse(question,{context:{searchMode:'order',searchText:'149567',pieceSearch:'500x96mm',status:'blocked',population:'replacement'}});
    expect(intent.clarification).toContain('negação');
    expect(intent.request).toEqual({searchMode:'order',searchText:'146740'});
    expect(intent.filters).toEqual({});
    expect(consultationNavigationAnswer(intent).actions).toEqual([]);
  });
  it('preserva o operador já suportado não concluídas como pendentes', () => {
    const intent=parse('peças não concluídas do pedido146740');
    expect(intent.clarification).toBeUndefined();
    expect(intent.request).toEqual({searchMode:'order',searchText:'146740',status:'pending'});
  });
  it.each(['todas as peças','sem filtros','limpar filtros','pedido146740 todas as peças'])('limpa filtros explícitos e mantém somente o alvo: %s', question => {
    const context={searchMode:'order',searchText:'146740',pieceSearch:'500x96mm',status:'blocked',population:'replacement',category:'sorrento',view:'missing'};
    const intent=parse(question,{context});
    expect(intent.request).toEqual({searchMode:'order',searchText:'146740'});
    expect(intent.clarification).toBeUndefined();
    expect(intent.filters).toEqual({});
    expect(consultationIntentFromHistory('pedido00042',[{role:'user',content:'pedido146740 medida500x96 peças bloqueadas'},{role:'user',content:question}]).request).toEqual({searchMode:'order',searchText:'00042'});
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
