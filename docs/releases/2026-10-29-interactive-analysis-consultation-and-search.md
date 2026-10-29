# Capacidade responsiva, consulta econômica e buscas da IA

## Causas corrigidas

A análise de capacidade herdava períodos anuais do Planejamento. Para cada dia, célula e turno, o cálculo voltava a percorrer todas as jornadas e alocações de cada pessoa. Com 44 pessoas e 16.060 jornadas, a projeção básica levava 28,8 segundos, ultrapassando o prazo do Worker. A página também recriava projeções e preparava o relatório completo a cada interação.

O cálculo agora prepara índices locais por pessoa e reutiliza as mesmas referências durante a análise. O Worker recebe somente os 14 campos necessários; cenários salvos e documentos não são clonados. Cliques, paginação e diálogos reutilizam a análise pronta. Preparar relatórios pertence ao clique de exportação.

A consulta de lotes repetia resumos, normalização e seleção para o mesmo snapshot. Resumos são preparados por conjunto imutável; a seleção usa `Set`, evitando custo quadrático. Atalhos secundários aguardam a composição principal. Desenhos possuem consultas compartilhadas por usuário/setor/geração/peça, com cache curto e invalidação após salvar imagens. Decodificação e vetorização usam o Worker existente sem alterar os algoritmos ou a impressão.

## Limites de trabalho e atualização

- CSV: um Worker por aba para parse, validação e base64; o mesmo `File` é lido uma vez. O cache é fraco e mantém até dois mapeamentos por leitura. A interface recebe um resumo e até cinco erros, sem clonar milhares de objetos de validação. Os bytes originais são preservados.
- Imagens: quatro uploads já existentes e um Worker de inspeção. Miniaturas são assinadas em grupos de até 24, com duas requisições simultâneas. O cache possui 96 entradas, prazo de cinco minutos e chave de autorização. Pendências e peças por imagem montam até 50 itens por vez.
- Buscas: códigos/usinagem passam de quatro leituras de peças para uma; pedidos usam até duas leituras, preservando resultados exatos antigos entre os parciais. Identificadores têm cache de dez segundos, no máximo 24 entradas, com singleflight e cancelamento por consumidor. Uma consulta manual sempre renova a leitura; alterações de importação, exclusão, conciliação e revisões relevantes invalidam o cache.
- Realtime: revisões remotas respeitam o orçamento declarado pelas projeções pesadas. A última mudança permanece pendente até o prazo, sem cancelar GETs em andamento ou perder o evento final. Cache sem observador fica desatualizado sem gastar rede. Escritas locais confirmadas e Atualizar continuam explícitos.
- Jobs: importação, imagens e conciliação continuam com os executores e checkpoints por lote. Nenhuma fila global de rede serializa operações independentes. Mudanças de conta, permissões ou setor mantêm as barreiras existentes.

## Banco e IA

A migração `20261029134900_workspace_owned_read_indexed_branches` separa as condições mutuamente exclusivas da view privada de recursos autorizados. Ela usa o índice existente e preserva OID, ACL, opções, políticas e conjunto autorizado. Não acrescenta índice, trigger, cache de ator ou custo de gravação. A prova anterior/posterior encontrou 31.744 identidades, sem inclusão ou remoção. O lote 15955 permanece pendente com seus oito faltantes documentados.

A IA compartilha uma gramática limitada de navegação e consulta: lote/carga, pedido, rastreabilidade, usinagem A/B, descrição abreviada, medidas, categorias, situação, originais/reposições e faltantes CSV. Preserva zeros e códigos alfanuméricos. UUIDs vêm somente da busca autorizada; ambiguidades exigem escolha. Perguntas reconhecidas não carregam o snapshot global nem usam inferência. Comandos de gravação permanecem nos fluxos de confirmação existentes. O contrato de URL permite acrescentar buscas futuras sem duplicar regras de acesso.

## Evidência e limites

| Ensaio | Antes | Depois |
| --- | ---: | ---: |
| Capacidade básica, 31 dias | 357 ms | 35–40 ms |
| Capacidade básica, 90 dias | 2.149 ms | 141–144 ms |
| Capacidade básica, 365 dias | 28.813 ms | 1.386–1.543 ms |
| Dez páginas de 20 mil registros | 326 ms | 18 ms |
| Seleção de 20 mil registros | 377 ms | 4 ms |

Os três horizontes de capacidade produziram os mesmos hashes SHA-256 das linhas originais. O pipeline detalhado anual completo terminou em 2.642 ms na fixture. São medições locais sintéticas; os tempos variam por dispositivo e carga, não são garantias de latência.

A consulta autorizada real do lote 15974 retornou as 3.061 peças e `complete=true` em 795 ms após a migração. O ensaio anterior de 4,59 segundos tinha leituras físicas: a diferença de cache impede atribuir toda a redução somente à mudança SQL. Na etapa de autorização aquecida, a comparação foi 53,7 → 22,9 ms, com cerca de 95% menos buffers.

Os testes cobrem igualdade de resultados, um único Worker durante cliques, exportação sob demanda, cancelamento e troca de escopo, arquivos exatos, cache/invalidação, imagens golden e privacidade da IA. Os workflows passam a incluir as novas regressões e contratos compartilhados. A suíte de SQL verifica 34 cenários de autorização e rollback.

Não foi possível medir a sessão autenticada em um navegador real: o navegador disponível abriu o login e o ensaio local está em uma rede isolada. O harness foi compilado e conferido por HTTP, mas não foi tratado como QA de navegador. Também não foi executado um teste de carga de múltiplos usuários reais; a quantidade de usuários suportada depende do padrão de uso e da infraestrutura.
