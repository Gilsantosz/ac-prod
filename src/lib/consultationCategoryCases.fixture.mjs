// Casos de classificação das categorias especiais da Consulta de Lotes e Pedidos.
// Usados pelo teste do frontend (vitest) e pelo teste de banco (PGlite) para
// garantir que src/lib/orderConsultationModel.mjs e private.consultation_features_v2
// devolvem exatamente as mesmas categorias. Textos baseados em descrições reais.
const piece = (name, extra = {}) => ({ piece_name: name, description: '', material: 'MDF', length: 600, width: 400, quantity: 1, ...extra });

export const CONSULTATION_CATEGORY_CASES = [
  // Captura de tela do usuário (pedido 147217): painel editável, não PaiLeo.
  { note: 'painel PaiLeo editável da captura', piece: piece('PAINEL PAILEO EDIT 450X626X15 626X450X15X450MM ROSA INFINITO', { length: 450, width: 626 }), categories: ['painel_edi', 'joinery'] },
  { note: 'painel edi', piece: piece('PAINEL EDI 600X400X15MM ITAPUA'), categories: ['painel_edi', 'joinery'] },
  { note: 'painel editável com acento', piece: piece('PAINEL EDITÁVEL 600X400X15MM'), categories: ['painel_edi', 'joinery'] },
  { note: 'painéis editáveis no plural', piece: piece('PAINÉIS EDITÁVEIS 600X400X15MM'), categories: ['painel_edi', 'joinery'] },
  { note: 'painel_edi com sublinhado', piece: piece('PAINEL_EDI 600X400'), categories: ['painel_edi', 'joinery'] },
  { note: 'PaiLeo editável sem a palavra painel', piece: piece('PAILEO EDIT 600X400X15MM'), categories: ['painel_edi', 'joinery'] },
  { note: 'edi na descrição complementar', piece: piece('PAINEL PAILEO 450X626X15', { description: 'Edit' }), categories: ['painel_edi', 'joinery'] },
  { note: 'palavra que só começa com edi não é Painel Edi', piece: piece('PAINEL EDICULA 600X400X15MM'), categories: [] },
  { note: 'painel comum', piece: piece('PAINEL 700X400X18X400MM ITAPUA'), categories: [] },
  // PaiLeo continua valendo para os produtos PaiLeo que não são o painel editável.
  { note: 'PaiLeo usinado ripado', piece: piece('PAILEO USINADO-RIPADO 2700X600X15MM ITAPUA'), categories: ['paileo', 'joinery'] },
  { note: 'régua do PaiLeo ripado conta nas duas categorias', piece: piece('REGUA PAILEO-RIPADO 2700X40X15MM FREIJO PURO'), categories: ['regua', 'paileo', 'joinery'] },
  { note: 'paileo no plural', piece: piece('PAILEOS 600X400'), categories: ['paileo', 'joinery'] },
  // Demais categorias.
  { note: 'tamburato', piece: piece('CHAPA TAMBURATO 37MM 2750X1830X37X1830MM'), categories: ['tamburato', 'joinery'] },
  { note: 'sorrento', piece: piece('FR DE GAV SORRENTO 18MM'), categories: ['sorrento', 'joinery'] },
  { note: 'pivotante', piece: piece('CHAPA PIVOTANTE 18MM 2400X600'), categories: ['pivotante', 'joinery'] },
  { note: 'gallardo', piece: piece('PAINEL GALLARDO ZERO 18MM 2400X600'), categories: ['gallardo', 'joinery'] },
  { note: 'travessa Maranello no fluxo comum', piece: piece('TRAVESSA MARANELLO BORDO 1', { route_steps: ['cut', 'edge'] }), categories: [] },
  { note: 'travessa Maranelo não herda flags legados de marcenaria', piece: piece('TRAVESSA MARANELO BORDO 2', { route_steps: ['cut', 'edge'], manual_joinery: true, requires_joinery: true }), categories: [] },
  { note: 'travessa sai do agrupamento de Marcenaria preservando o roteiro histórico', piece: piece('TRAVESSA MARANELLO', { route_steps: ['cut', 'joinery'] }), categories: [] },
  { note: 'porta Maranello continua especial', piece: piece('PTA INF ESQ MARANELLO'), categories: ['maranello', 'joinery'] },
  { note: 'maranelo com um L', piece: piece('PTA INF DIR 18D MARANELO'), categories: ['maranello', 'joinery'] },
  { note: 'régua com acento', piece: piece('RÉGUA 2700X100X18X100MM BRANCO TX'), categories: ['regua', 'joinery'] },
  { note: 'mão amiga não é produto de Marcenaria', piece: piece('MÃO AMIGA 500X300X18X300MM QUALQUER'), categories: ['mao_amiga'] },
  { note: 'mão francesa', piece: piece('MAO-FRANCESA 300X300'), categories: ['mao_francesa', 'joinery'] },
  { note: 'filete Miranda', piece: piece('FILETE MIRANDA 1 BORDO'), categories: ['filete_miranda'] },
  { note: 'filete sem Miranda', piece: piece('FILETE 1 BORDO'), categories: [] },
  { note: 'peça comum', piece: piece('PRATELEIRA 600X250X18MM'), categories: [] },
  { note: 'painel grande', piece: piece('PAINEL 1300X1301X18MM', { length: 1300, width: 1301 }), categories: ['painel_grande'] },
  { note: 'dimensão especial', piece: piece('PRATELEIRA 1300X1301X18MM', { length: 1300, width: 1301 }), categories: ['dimensao_especial'] },
  { note: 'só uma medida acima de 1.200 mm não conta', piece: piece('PRATELEIRA 2700X600', { length: 2700, width: 600 }), categories: [] },
  { note: 'marcenaria cadastrada', piece: piece('PRATELEIRA 600X250X18MM', { manual_joinery: true }), categories: ['joinery'] },
  { note: 'marcenaria no roteiro', piece: piece('PRATELEIRA 600X250X18MM', { route_steps: ['cut', 'Marcenaria'] }), categories: ['joinery'] },
];
