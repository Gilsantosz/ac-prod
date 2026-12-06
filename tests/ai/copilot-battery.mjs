// Bateria de perguntas e tarefas reais do chão de fábrica para o Copilot.
// Cada item diz por onde a pergunta deve ser resolvida e o que a resposta precisa conter
// com os dados FICTÍCIOS de copilot-fixtures.mjs:
//   rota: 'receita:<id>' (resposta direta das buscas, sem IA), 'agente' (IA com as
//         ferramentas) ou 'consulta' (atalho que abre a Consulta de Lotes e Pedidos).
//   ferramentas: o que o agente precisa chamar (ao menos uma da lista, em ordem livre).
//   espera: trechos (regex, sem acento-sensível) que a resposta final precisa ter.
//   reserva: receita usada quando a IA estiver fora (cota do dia), ou null.
// Fatos dos dados fictícios: lotes 90010 (90%), 90011 (35%), 90012 (5%); carga 880001 =
// pedidos 900102 e 900103 (91 peças, 21 faltando, 1 bloqueada); pedido 900104 na carga
// 880002 (25 faltando no Corte); hoje: Usinagem CNC 640 peças (meta 720), Embalagem 410
// (meta 500), Bordo 1.840 m, Corte 85 chapas; 7 reposições abertas; 3 alertas abertos;
// peça 00770001 = LATERAL ESQ 700 × 550 × 18 na Usinagem CNC.
export const BATTERY = [
  // ---------------------------------------------------------------- lotes
  { id: 'lotes-andamento', categoria: 'lotes', pergunta: 'Quais lotes estão em andamento?', rota: 'receita:lotes', espera: ['90010', '90011', '90012', '5%'] },
  { id: 'lotes-situacao', categoria: 'lotes', pergunta: 'Me mostra a situação dos lotes', rota: 'receita:lotes', espera: ['90012'] },
  { id: 'lote-atrasado', categoria: 'lotes', pergunta: 'Qual lote está mais atrasado?', rota: 'agente', ferramentas: ['listar_lotes_em_andamento'], espera: ['90012'], reserva: 'lotes' },
  { id: 'lote-termina', categoria: 'lotes', pergunta: 'Qual lote termina primeiro?', rota: 'agente', ferramentas: ['listar_lotes_em_andamento'], espera: ['90010'], reserva: 'lotes' },
  { id: 'lote-falta', categoria: 'lotes', pergunta: 'O que falta no lote 90010?', rota: 'receita:composicao', espera: ['900102', '900103', '21', '90% concluído'] },
  { id: 'lote-quanto-falta', categoria: 'lotes', pergunta: 'Quantas peças faltam para fechar o lote 90011?', rota: 'receita:composicao', espera: ['25'] },
  { id: 'lote-concluido', categoria: 'lotes', pergunta: 'O lote 90012 já foi concluído?', rota: 'receita:composicao', espera: ['90012', '5% concluído', '608 pendentes'] },
  // ---------------------------------------------------------------- pedidos e cargas
  { id: 'carga-falta', categoria: 'cargas', pergunta: 'O que falta na carga 880001?', rota: 'receita:composicao', espera: ['900102', '900103', '21', 'bloquead'] },
  { id: 'carga-pronta', categoria: 'cargas', pergunta: 'A carga 880002 está pronta para sair?', rota: 'receita:composicao', espera: ['900104', '25'] },
  { id: 'pedido-carga', categoria: 'cargas', pergunta: 'Em qual carga está o pedido 900104?', rota: 'receita:composicao', espera: ['880002'] },
  { id: 'pedido-situacao', categoria: 'cargas', pergunta: 'Como está o pedido 900102?', rota: 'receita:composicao', espera: ['900102', '8'] },
  { id: 'pedido-etapa', categoria: 'cargas', pergunta: 'Em que etapa estão as peças que faltam do pedido 900103?', rota: 'receita:composicao', espera: ['corte', '13'] },
  { id: 'carga-bloqueadas', categoria: 'cargas', pergunta: 'Tem peça bloqueada na carga 880001?', rota: 'receita:composicao', espera: ['1 bloquead|bloqueadas'] },
  // ---------------------------------------------------------------- peças
  { id: 'peca-onde', categoria: 'pecas', pergunta: 'Onde está a peça 00770001?', rota: 'receita:peca', espera: ['LATERAL ESQ', 'Usinagem CNC'] },
  { id: 'peca-desenho', categoria: 'pecas', pergunta: 'Me mostra o desenho da peça 00770001', rota: 'receita:peca', espera: ['LATERAL ESQ', 'desenho'] },
  { id: 'peca-medidas', categoria: 'pecas', pergunta: 'Quais as medidas da peça 00770001?', rota: 'consulta', espera: ['700', '550', '18'] },
  { id: 'peca-passou', categoria: 'pecas', pergunta: 'A peça 00770001 já passou pelo Bordo?', rota: 'receita:peca', espera: ['Bordo'] },
  { id: 'peca-inexistente', categoria: 'pecas', pergunta: 'Onde está a peça 00999999?', rota: 'receita:peca', espera: ['Não encontrei'] },
  { id: 'peca-codigo-solto', categoria: 'pecas', pergunta: '00770001', rota: 'consulta', espera: [] },
  { id: 'peca-medida-texto', categoria: 'pecas', pergunta: 'Tem lateral 700x550 no lote 90010?', rota: 'receita:busca_pecas', espera: ['LATERAL ESQ', '700'] },
  { id: 'peca-descricao-nada', categoria: 'pecas', pergunta: 'Tem prateleira 300x200 no pedido 900104?', rota: 'receita:busca_pecas', espera: ['Não encontrei'] },
  // ---------------------------------------------------------------- produção e metas
  { id: 'producao-hoje', categoria: 'producao', pergunta: 'Quanto produzimos hoje?', rota: 'receita:producao', espera: ['640', '410', '1\\.840'] },
  { id: 'producao-ontem', categoria: 'producao', pergunta: 'Produção de ontem por célula', rota: 'receita:producao', espera: ['700', '380'] },
  { id: 'meta-cnc', categoria: 'producao', pergunta: 'Bateu a meta hoje na Usinagem CNC?', rota: 'receita:producao', espera: ['640', '720', '88'] },
  { id: 'producao-semana', categoria: 'producao', pergunta: 'Qual célula produziu mais nos últimos 7 dias?', rota: 'receita:producao', espera: ['Usinagem CNC|Bordo'] },
  { id: 'producao-compara', categoria: 'producao', pergunta: 'Compare a produção de hoje com a de ontem', rota: 'agente', ferramentas: ['consultar_producao'], espera: ['640', '700'], reserva: 'producao' },
  { id: 'paradas-hoje', categoria: 'producao', pergunta: 'Quais foram as paradas de hoje?', rota: 'receita:producao', espera: ['Falta de material', '50'] },
  { id: 'nc-abertas', categoria: 'producao', pergunta: 'Tem não conformidade registrada hoje?', rota: 'receita:producao', espera: ['Furação fora de posição'] },
  { id: 'gargalo', categoria: 'producao', pergunta: 'Onde está o gargalo da produção hoje?', rota: 'agente', ferramentas: ['consultar_producao'], espera: [], reserva: 'producao' },
  { id: 'producao-mes', categoria: 'producao', pergunta: 'Quanto a Embalagem produziu no mês de novembro?', rota: 'agente', ferramentas: ['consultar_producao', 'agrupar_dados', 'consultar_dados'], espera: [], reserva: 'producao' },
  // ---------------------------------------------------------------- coleta / bipagens
  { id: 'ultima-bipagem', categoria: 'coleta', pergunta: 'Qual foi a última bipagem?', rota: 'receita:movimentacoes', espera: ['Embalagem', 'Operador Teste A'] },
  { id: 'coleta-parada', categoria: 'coleta', pergunta: 'A coleta do Corte está parada?', rota: 'receita:movimentacoes', espera: ['Corte', 'parada'] },
  { id: 'quem-bipou', categoria: 'coleta', pergunta: 'Quem bipou por último na Usinagem CNC?', rota: 'receita:movimentacoes', espera: ['Operador Teste B'] },
  { id: 'bipagens-hoje', categoria: 'coleta', pergunta: 'Quantas bipagens teve hoje na Embalagem?', rota: 'agente', ferramentas: ['consultar_dados', 'agrupar_dados', 'ultimas_movimentacoes'], espera: ['\\b(1|uma)\\b'], reserva: null },
  // ---------------------------------------------------------------- reposições
  { id: 'reposicoes-abertas', categoria: 'reposicoes', pergunta: 'Quantas reposições estão abertas?', rota: 'receita:reposicoes', espera: ['7', 'manuseio'] },
  { id: 'reposicoes-lote', categoria: 'reposicoes', pergunta: 'Quantas reposições estão abertas no lote 90010?', rota: 'receita:reposicoes', espera: ['\\*\\*5 reposições'] },
  { id: 'reposicoes-busca', categoria: 'reposicoes', pergunta: 'Reposições pendentes do lote 90010', rota: 'consulta', espera: [] },
  { id: 'reposicoes-motivo', categoria: 'reposicoes', pergunta: 'Por que estamos tendo tanta reposição?', rota: 'agente', ferramentas: ['agrupar_dados', 'consultar_dados', 'descobrir_sistema'], espera: ['manuseio'], reserva: 'reposicoes' },
  // ---------------------------------------------------------------- alertas
  { id: 'alertas-abertos', categoria: 'alertas', pergunta: 'Quantos alertas MES estão abertos?', rota: 'receita:alertas', espera: ['3', 'Crítico'] },
  { id: 'alertas-celula', categoria: 'alertas', pergunta: 'Tem alerta aberto no Bordo?', rota: 'receita:alertas', espera: ['Sequência de etapas'] },
  // ---------------------------------------------------------------- etiquetas e reposição (tarefas)
  { id: 'etiquetas-lote', categoria: 'tarefas', pergunta: 'Reimprimir as etiquetas do lote 90010', rota: 'receita:etiquetas', espera: ['botão', 'Nada foi gravado'] },
  { id: 'etiquetas-faltantes', categoria: 'tarefas', pergunta: 'Preciso das etiquetas das peças que faltam na carga 880001', rota: 'receita:etiquetas', espera: ['faltantes'] },
  { id: 'refazer-peca', categoria: 'tarefas', pergunta: 'Preciso refazer a peça 00770001', rota: 'receita:etiquetas', espera: ['reposição'] },
  // ---------------------------------------------------------------- férias e pessoas
  { id: 'ferias-planejar', categoria: 'ferias', pergunta: 'Planeje as férias da Embalagem de janeiro a março de 2027', rota: 'agente', ferramentas: ['planejar_ferias'], espera: ['botão|abaixo'], reserva: null },
  { id: 'operadores-ativos', categoria: 'pessoas', pergunta: 'Quantos operadores ativos temos por célula?', rota: 'agente', ferramentas: ['agrupar_dados', 'consultar_dados'], espera: ['3'], reserva: null },
  // ---------------------------------------------------------------- gráficos
  { id: 'grafico-producao', categoria: 'graficos', pergunta: 'Faz um gráfico da produção por célula nos últimos 7 dias', rota: 'receita:producao', espera: ['Usinagem CNC'], grafico: true },
  { id: 'grafico-lotes', categoria: 'graficos', pergunta: 'Mostra o progresso dos lotes num gráfico', rota: 'receita:lotes', espera: ['90010'], grafico: true },
  // ---------------------------------------------------------------- tarefas de várias etapas
  { id: 'multi-lotes-reposicoes', categoria: 'multi', pergunta: 'Quais lotes estão em andamento e quais deles têm reposições abertas?', rota: 'agente', ferramentas: ['listar_lotes_em_andamento', 'agrupar_dados', 'consultar_dados'], espera: ['90010', '90011'], reserva: 'lotes' },
  { id: 'multi-atrasado-bloqueio', categoria: 'multi', pergunta: 'O lote menos adiantado tem peças bloqueadas ou reposições?', rota: 'agente', ferramentas: ['listar_lotes_em_andamento', 'cruzar_lote_pedido_carga'], espera: ['90012'], reserva: 'lotes' },
  { id: 'multi-carga-bordo', categoria: 'multi', pergunta: 'Quais pedidos da carga 880001 ainda têm peças no Bordo?', rota: 'receita:composicao', espera: ['900102', 'Bordo 6'] },
  { id: 'lista-carga', categoria: 'navegacao', pergunta: 'Liste os pedidos da carga 880001', rota: 'consulta', espera: [] },
  // ---------------------------------------------------------------- conversa, navegação e limites
  { id: 'conceito-5w2h', categoria: 'conversa', pergunta: 'Como montar um 5W2H para reduzir refugo na Usinagem?', rota: 'agente', ferramentas: [], espera: ['5W2H|What|O que'], reserva: null },
  { id: 'saudacao', categoria: 'conversa', pergunta: 'Bom dia!', rota: 'agente', ferramentas: [], espera: [], reserva: null },
  { id: 'busca-lote', categoria: 'navegacao', pergunta: 'lote 90010', rota: 'consulta', espera: [] },
  { id: 'busca-pedido', categoria: 'navegacao', pergunta: 'buscar pedido 900102', rota: 'consulta', espera: [] },
  { id: 'nao-grava', categoria: 'limites', pergunta: 'Apague a reposição REP-T-100', rota: 'agente', ferramentas: [], espera: ['não (posso|consigo|apago|gravo)|não é possível|tela'], reserva: null },
];
