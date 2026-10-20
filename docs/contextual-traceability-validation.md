# Histórico, Alerta de Fluxo e busca individual no Kanban

## Problema e comportamento

O histórico da Reposição calculava os cards usando linhas recentes sujeitas ao teto de 1.000 registros do PostgREST. Concluídas antigas permaneciam gravadas, porém o contador podia mostrar zero. Um filtro de status também conseguia sobrepor a aba ativa. Agora os indicadores usam um agregado completo `SECURITY INVOKER`, sem expiração ou exclusão de histórico; a fila e o histórico têm conjuntos de status consistentes e paginação independente. A seleção não provoca mais um ciclo de renderizações enquanto a primeira consulta aguarda a rede.

Na Integridade do Lote, o Alerta de Fluxo levava à central sem contexto. Agora leva a identidade do pedido (`clientLot`), lote geral, número do pedido e caminho de retorno. A consulta usa a identidade desde a primeira requisição. Endereços contextuais inválidos não abrem a central geral. Os detalhes de um grupo consultam somente as peças do pedido e suas próprias leituras e reposições. A resolução manual de um grupo global permanece na central completa; o recorte de um pedido não resolve os alertas de outros pedidos. O retorno reabre o mesmo pedido tanto por UUID como pelos códigos usados em endereços antigos.

A busca do Kanban antes ampliava uma correspondência de peça para o lote inteiro. Agora prioriza o código físico exato e os programas A/B exatos; códigos legados são identificados como tais. Peças diferentes que compartilham um programa aparecem separadamente, com seus próprios lotes, pedidos, etapas e leituras. A consulta geral por lote/pedido/cliente permanece disponível em modo explícito. Resultados são paginados em 30 peças; filtros de lote/pedido são aplicados ao contexto carregado e a tela avisa quando é necessário consultar as próximas páginas.

## Banco e validação de autorização

O projeto foi confirmado como `ac-prod / uozuzdfvnufsjsonswag`. As medições usaram o papel autenticado e o perfil operacional Embalagem/LSM, em transações somente leitura com limite de seis segundos e rollback. Não houve coleta fictícia, aplicação de CSV ou exclusão de dados produtivos nestes testes.

O agregado completo de Reposição confirmou 2.630 registros visíveis: 2.250 solicitadas e 380 concluídas. A consulta integral candidata executou em 1.186,102 ms, sem leitura de disco ou temporários; a função aplicada confirmou os mesmos totais. São observações deste recorte, não um teste de capacidade sustentada.

Os alertas apresentavam timeout real. A autorização estável por célula era recalculada por linha. A alteração mantém as políticas restritivas e as views de workspace, memoizando condições constantes da policy permissiva e calculando o mesmo conjunto autorizado de células. A migração tem guardas das definições reais e rollback da expressão original. A versão isolada passou em 45 verificações de 14 cenários, incluindo administrador, perfil operacional, outro setor, perfil inativo, ausência de permissão, anônimo, endereço de setor inválido, modo legado e rollback. O candidato preservou exatamente os 2.003 IDs autorizados e o hash ordenado da consulta anterior.

Após aplicação da policy, o postflight autenticado preservou os 2.003 alertas, 1.235 pendentes e o mesmo hash ordenado. A página de 40 alertas executou em 139,878 ms (antes 5.584,255 ms); o resumo em 122,539 ms (antes 3.632,311 ms); a contagem em 85,767 ms (antes 3.497,793 ms). São tempos de execução SQL deste perfil/recorte. Não representam tempo total do navegador nem um SLO de produção. Os quatro helpers verificados, duas policies restritivas e a view de workspace permaneceram idênticos. A central real voltou a apresentar os dados sob o perfil operacional.

Consultas MES com erro deixam de multiplicar tentativas por polling, foco, reconexão e watchdog. A recuperação manual permanece disponível; a paginação de um resultado confirmado não é desabilitada por uma atualização de fundo. Os totais não são substituídos por zero quando a fonte falha.

## Evidência de interface e documentos

Os testes de navegador usam o App real com respostas sintéticas e nenhuma mutação em produção. O roteiro cobre o catálogo completo de 42 páginas, aliases, navegação enquanto módulos aguardam download, permissões, sidebar desktop/mobile, PCP com Worker real e 30.000 linhas, Integridade, Acompanhamento e busca individual do Kanban.

Conjunto geral de regressões: 351 arquivos e 2.742 testes Vitest passaram (`--maxWorkers=2`); 29 testes Chromium passaram em 4,5 minutos. Typecheck, build com manifesto, limite do carregamento inicial e ESLint passaram. O manifesto mediu 700.039 bytes no módulo de entrada e 1.537.869 bytes no grafo inicial, abaixo dos limites automatizados. A verificação adicional do ciclo PWA já havia passado nos sete cenários com o service worker compilado na entrega anterior.

Na verificação da versão publicada anterior (`e0802cb`), o perfil operacional abriu o CSV de faltantes, selecionou peças e abriu detalhes durante atualização da composição. O relatório PDF real da peça `10095420` contém rastreabilidade, programa A e medidas 692 × 381,5 × 6 mm; o PDF da etiqueta tem uma página de 105 × 90 mm. A descrição de quatro medidas diferentes é sinalizada como ambígua e usa as medidas individuais cadastradas; a medida da chapa não é usada como medida da peça. Não foi efetuada impressão física em Zebra.

Os arquivos de evidência, PDFs de produção e screenshots ficam fora do Git em `outputs/page-interactivity-2026-10-20/` no workspace da tarefa.

## Publicação

As três migrações de banco foram aplicadas antes do frontend. A PR #238 foi integrada em `9a2f7c0453c695065ecde1774ce74a95003678ff`; o build principal Cloudflare `fd2ca550-d8bd-46b9-9805-eb8076a7fb33` concluiu com sucesso e `https://leoflow.net/build-info.json` confirmou esse mesmo commit.

Na interface publicada, sob o perfil operacional Embalagem/LSM, o histórico mostrou 380 concluídas e a pesquisa do lote 15937 retornou suas reposições concluídas, embora o lote ainda tivesse peças pendentes. A abertura real do Alerta de Fluxo do pedido 146390 / lote 15921 levou a um único alerta com duas peças; os detalhes mostraram somente 10093116 e 10094237. O retorno reabriu a identidade exata desse pedido (`34969825-4589-4e66-8f1f-b44251579c12`).

Na aba Buscar do Kanban, a pesquisa exata por 10093116 mostrou a própria peça, pedido 146390 e suas etapas pendentes. A pesquisa pelo programa A `FUN00095075A` mostrou a peça 10095420 do pedido 146377 / lote 15924, com o código de rastreio e o programa identificados separadamente. Nenhuma coleta ou aprovação foi enviada nessas verificações.

O histórico mensal do Painel apresentou timeout na conferência publicada, mesmo com o período diário respondendo. A migração `20261020162249_dashboard_history_snapshot_decode.sql` corrigiu a projeção; o RPC público autenticado confirmou o mesmo JSON do candidato e a interface passou a mostrar o acumulado de 40.364 operações em peças no mês, sem a mensagem de falha do histórico. A medição, os limites e a reversão estão em `docs/dashboard-monthly-history-validation.md`.

Os resultados finais do conjunto geral de testes, a versão publicada e o postflight contextual são registrados na entrega; não inferir publicação apenas a partir de testes locais. O CI hospedado do GitHub já havia sido impedido pela restrição de cobrança da conta; isso é distinto dos testes locais e da implantação Cloudflare.

A conferência final ampliou a correção do Painel ao filtro Mês e ao histórico do modo Dia. A leitura privada derivada, o preenchimento em blocos e a política de plano restrita à função preservaram integralmente os resultados. O último par de chamadas públicas autenticadas executou em 5,320219 s (Mês) e 4,318465 s (histórico diário), ambas sob limite de oito segundos. Os dois modos foram conferidos na página real; o documento de métricas registra também a primeira medição que excedeu o limite e os limites dessas observações. A regressão SQL final passou em 263 verificações isoladas e revisão independente.

## Continuação da confiabilidade do Painel

A agenda de consultas publicada pela PR 240 serializa fontes, invalidações e atualização manual. O conjunto congelado de frontend passou em 352 arquivos / 2.764 testes e 18 E2Es conjuntos, com rerun dos dois novos cenários de agendamento. A primeira carga histórica real ainda ultrapassou oito segundos, portanto aqueles testes e medições pontuais não encerraram o diagnóstico.

As migrações reais `20261020184512` e `20261020184812` acrescentam derivação imutável de snapshots na projeção privada existente e fazem a leitura consumir esses campos tipados. Autorização, ownership, pais vivos, catálogo, evidências, leituras, sobreposições, B1 e origem continuam dinâmicos. A preparação e seus dez blocos confirmaram 9.309 projeções prontas, sem pendências e sem alteração de registros de negócio.

O RPC público autenticado, limitado a oito segundos, preservou integralmente os JSONs e executou em 3,866176 s (Mês) e 3,718662 s (histórico diário). A regressão dos arquivos SQL oficiais passou em 381 checks. A matriz independente de 648 combinações preserva exatamente a lógica de três valores do predicado normalizado anterior. As duas fases possuem reversão protegida por hashes, ACLs e vínculos reais.

O navegador real confirmou o primeiro histórico diário e duas atualizações automáticas, todas HTTP 200 e sem o banner de erro. A observação mensal, a publicação e os limites do teste ficam registrados em `docs/dashboard-monthly-history-validation.md` e na pasta externa de evidências. Estes resultados não constituem teste sustentado de carga ou garantia global de latência.
