# Carregamento do acompanhamento de lotes

O catálogo aguardava até dez bundles completos por página, repetindo modelo de 90 dias e contabilidade da rota. Cada bundle somava duas consultas no orçamento de 8 segundos da API. Logs de produção apresentaram SQLSTATE 57014. Medições somente de leitura, com papel authenticated e contexto real de setor: bundle 8,588 s; previsão isolada 6,246 s; rota isolada 3,412 s. São amostras diagnósticas, não percentis ou certificação de capacidade.

O catálogo agora retorna metadados paginados e contagem exata. Apenas o lote selecionado calcula previsão e rota, em paralelo, nos dois endpoints invoker já existentes e autorizados. Cada card não consultado indica que o andamento depende da abertura; indicadores, previsão e pedidos de fase final são explicitamente do lote selecionado, sem volumes fictícios ou totais parciais apresentados como globais.

As leituras são canceladas ao navegar/trocar setor e têm prazo de 15 segundos. Não há retry ou polling após erro; Atualizar repete catálogo, origem e detalhes pertinentes. O intervalo saudável é 60 segundos, com cache de 60 segundos. A atualização do URL mantém o ID canônico e não reinicia os detalhes já carregados.

Nenhuma migração, concessão, configuração de timeout, política RLS ou dado operacional foi alterado. Erro de autorização ou timeout em qualquer endpoint continua sendo erro; fallback de compatibilidade só ocorre quando um endpoint está ausente, sem esconder uma falha do outro.

Validação: unidade cobre paralelismo, acesso negado, cancelamento, orçamento de rede, fallback, catálogo sem previsões e resposta incompleta. Navegador cobre catálogo visível antes da previsão, somente um lote calculado em página com dez itens, desktop/celular, falha sem tempestade de retries e recuperação manual. Auth/HTTP são sintéticos, Service Worker bloqueado e Realtime fechado nesses cenários. Contratos de produção são conferidos somente por leitura. O ambiente local bloqueia o Chromium; regressão completa roda no CI, e um workflow posterior ao deploy exige o SHA correto nos dois domínios antes de repetir os testes no bundle publicado.
