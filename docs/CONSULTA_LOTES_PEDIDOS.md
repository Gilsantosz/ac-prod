# LeoFlow — Consulta de Lotes e Pedidos

Versão da classificação: 4, atualizada em 15/10/2026.
Rota após integração: `/consulta-pedidos`.

## Integração e publicação

A funcionalidade é integrada à rota protegida `/consulta-pedidos` e ao menu Operação, com a permissão existente `view_traceability`. A publicação deve seguir o PR, as verificações do repositório e o build produtivo de `main` na Cloudflare. Um upload de versão de prévia não comprova publicação em leoflow.net.

Esta versão é somente leitura. **Não exige migração, nova tabela, função SQL, mudança de RLS ou chave privilegiada.** Usa o cliente e as políticas atuais do sistema. Não desative controles de acesso para instalá-la.

## O que a versão implementa

Pesquisa por lote geral/carga, lote do pedido, número de pedido e código de barras completo. Havendo mais de um resultado, apresenta opções identificadas, sem escolher silenciosamente uma delas. O cadastro existente é a fonte dos dados, sem gerar cópias de pedidos ou peças.

A página apresenta composição original e reposições separadas; quantidade total; quantidade de peças especiais sem duplicidade entre categorias; especiais não concluídas; registros com dados a revisar; onze filtros clicáveis; tabela paginada; e painel lateral com identificação, medidas, origem da classificação e situação do roteiro. Mão francesa não possui card próprio; sua identificação permanece no detalhe e no agrupamento de marcenaria. Cards com peças recebem realce. Cards, indicadores e etiquetas usam o componente compartilhado `VisualIcon`, com símbolos por família e as mesmas cores para os temas claro/escuro. A identidade da Marcenaria é a mesma usada nas células produtivas. Em telas pequenas cada linha mostra código, descrição completa, medidas, destaques e situação sem rolagem horizontal. O detalhe oferece acesso à busca da Rastreabilidade com o código preenchido.

Ao clicar em um card de categoria, a consulta limpa a situação anterior, volta à página 1 e leva o foco/rolagem ao resumo correspondente, respeitando a preferência de movimento reduzido. Clicar novamente no mesmo card mantém essa categoria; para retirar o filtro, use Limpar filtros ou Ver todas as peças. O resumo informa o total filtrado e o intervalo visível, de até 50 registros por página. Os indicadores gerais mantêm o total da composição selecionada. Os cards Especiais não concluídas e Dados a revisar aplicam suas situações próprias.

As classes e os componentes usam o tema atual. A página é registrada no menu Operação e utiliza a permissão existente `view_traceability`, além do workspace de setor existente. Não modifica o fluxo de Coleta, metas, gamificação ou lançamentos.

## Regras de classificação e contagem

O nome e a descrição são normalizados para reconhecimento de maiúsculas/minúsculas e acentos. Os tipos reconhecidos são Tamburato, Sorrento, Pivotante, Mão francesa, Mão amiga, Gallardo, Maranelo, Réguas, PaiLeo e Painel Edi. Gallardos, Maranello, régua/réguas e painel/painéis Edi são aceitos, inclusive com separador de espaço, hífen ou sublinhado em Painel Edi. Menções encontradas exclusivamente no material geram revisão, não confirmação automática do produto. Os tipos, exceto Mão francesa, possuem card próprio, além dos agrupamentos por dimensão e marcenaria.

A regra dimensional usa os campos `length` e `width` da peça em milímetros: comprimento e largura precisam ser finitos, positivos e ambos estritamente maiores que 1.200. Não usa `height` nem as dimensões de chapa escritas no material. 1.300 × 1.250 entra; 2.400 × 800, 1.200 × 1.500 e 1.200 × 800 não entram. Medidas ausentes/inválidas exigem revisão e não satisfazem essa regra.

Quando o texto confirma painel e ambas as medidas ultrapassam o limite, a classificação é Painel grande. Outros produtos recebem Dimensão acima de 1.200 mm. Quando o tipo já foi identificado (por exemplo, Régua ou Maranelo), a medida não gera pedido indevido de confirmação de painel; se o tipo é desconhecido, continua exigindo revisão. As duas classificações são agrupadas no filtro Dimensões > 1.200 mm.

PaiLeo apresenta a orientação “Embalagem especial: caixa”; Painel Edi apresenta “Embalagem padrão”. A indicação aparece no card, nas etiquetas da peça e no detalhe. É uma orientação de consulta, sem criar volumes, alterar roteiro ou registrar produção na Embalagem. Outros produtos não recebem embalagem padrão por suposição. Se o texto identificar os dois tipos simultaneamente, a orientação exige revisão em vez de escolher uma embalagem arbitrariamente.

Marcenaria especial considera os campos `manual_joinery`, `manual_joinery_reason` e `requires_joinery`, além da etapa Marcenaria/joinery no roteiro, etapa atual ou etapas concluídas. Também agrupa os produtos Tamburato, Sorrento, Pivotante, Mão francesa, Gallardo, Maranelo, Réguas, Paileo e Painel Edi identificados no nome/descrição. Mão amiga e dimensão acima de 1.200 mm, isoladamente, não geram essa classificação; uma indicação explícita de marcenaria no cadastro/roteiro continua visível. O motivo aparece no detalhe, distinguindo cadastro, roteiro e tipo de produto. Esse agrupamento não adiciona etapas nem altera a conclusão do roteiro cadastrado. Uma peça que pertença a vários tipos continua contando uma única vez no total de especiais.

Uma peça pode receber mais de uma categoria, mas entra uma única vez no indicador de especiais. Componentes de tamburato são contabilizados como peças/componentes, nunca automaticamente como conjuntos montados. Leituras em várias etapas não aumentam a composição.

A contagem usa `quantity` dos registros ativos e únicos por `id`, não o número de eventos produtivos. Canceladas e substituídas são excluídas mesmo quando `is_active` ainda está verdadeiro, incluindo as variantes de status em português. Quantidades ausentes/inválidas são sinalizadas e excluídas da soma em peças, sem inventar uma unidade. Reposições são uma população separada. O campo retrabalho é indicado sem multiplicar registros existentes.

Conclusão significa que as etapas aplicáveis do roteiro anterior à embalagem/expedição estão em `completed_steps`. Os nomes em português e inglês são comparados pela etapa canônica, inclusive em roteiros e conclusões com idiomas misturados. Embalagem/expedição estão fora da operação atual e não geram pendência nesta consulta. Roteiro ausente não é tratado como conclusão. Bloqueios prevalecem. Conclusão nesta página NÃO significa entrega do pedido.

## Leitura, atualização e limites

A versão usa o cliente Supabase atual, incluindo `workspaceFetch`, contexto por setor, abortamento e barreira de respostas antigas. A autorização efetiva permanece nas políticas do banco; filtros do navegador não substituem RLS.

Carrega somente a composição selecionada e os cadastros relacionados. A leitura usa lotes de 500 registros com paginação por `id`, e confere a quantidade de registros no início e no fim. Os totais só aparecem após leitura completa. Os filtros e a paginação visual, de 50 linhas, usam essa composição carregada, não uma soma da página visível.

O limite de proteção é 50.000 registros por leitura/composição, não uma capacidade garantida de desempenho. A aplicação solicita uma consulta menor quando o limite é excedido. A carga de consultas simultâneas e o tempo de resposta precisam ser medidos no ambiente real.

As verificações de contagem detectam alterações na quantidade durante a leitura, mas NÃO constituem uma transação única/snapshot do banco. Atualizações de campos que mantenham a mesma contagem podem ocorrer durante a leitura. O botão Atualizar é explícito; não existe atualização contínua/polling nesta página. Detalhes arquivados não são somados como se estivessem ativos; há aviso ao detectar lote com arquivamento.

## Limites funcionais desta primeira versão

Não inclui editor de regras, confirmação manual auditada, exportação, estimativa de tempo de produção, agregação SQL nova, integração de alertas automáticos ou migração de classificações antigas. Não declara que todo produto foi tecnicamente identificado: evidência insuficiente é revisão. Os dados devem ser corrigidos na origem/PCP, sem alterar a produção pela tela de consulta.

## Arquivos e integração

Novos arquivos de produção:

- `src/pages/OrderConsultation.jsx`: interface.
- `src/lib/orderConsultationService.js`: leitura paginada e relacionada.
- `src/lib/orderConsultationModel.mjs`: regras e contagens puras.

Testes: `src/lib/orderConsultation.test.js` integra ao Vitest as 47 verificações executáveis de `tests/order-consultation/check.mjs`. O adaptador de consulta projeta somente os campos solicitados, para detectar omissões na leitura de marcenaria. `src/pages/OrderConsultation.test.jsx` verifica busca, filtros sem alteração dos totais, separação das reposições, detalhe e atalho com zeros iniciais, erro de leitura, bloqueio sem setor, os Gallardo manuais, exigência de ambas as medidas acima do limite, produtos e exceções de marcenaria, limpeza de situação ao clicar no card, navegação/foco e paginação com 2.676 peças, remoção do card Mão francesa e orientação de embalagem. `src/lib/visualIdentity.test.js` confere a identidade visual compartilhada e a cobertura de todos os cards.

O instalador faz alterações pontuais em `src/App.jsx`, `src/config/appRoutes.js` e `src/components/traceability/LotSearch.jsx`. Ele não substitui esses arquivos por versões antigas completas, não instala dependências, não muda o Worker e não executa commit/push/deploy. Confere todos os pontos antes de escrever, rejeita conflitos e mantém backup temporário fora do repositório.

## Validação necessária no projeto completo

Os testes de lógica e serviço com dados sintéticos cobrem limites dimensionais, classificação, marcenaria manual, somas, registros duplicados/inativos, reposições, paginação acima de 500 registros, FK alternativa, erros, cancelamento e troca de setor simulada. Não são testes de segurança com usuários reais.

Os testes de interface usam os componentes reais e serviços simulados. Esses testes não substituem a validação autenticada em navegador com usuários LSM/CS.

É obrigatório executar no checkout real: lint, typecheck, suíte unitária, auditoria existente e build; testar a tela no navegador; e conferir usuários/setores LSM e CS. A validação de sintaxe isolada não substitui essas etapas. Não publicar com falhas ou remover verificações para obter um resultado verde.

Casos de aceite no navegador: login obrigatório; menu conforme permissão; busca de lote geral e pedido; resultado ambíguo; código com zeros iniciais; filtros que não mudam os totais gerais; painel de detalhe; atalho preenchido na Rastreabilidade; original/reposição; troca de setor durante carregamento; perda de autorização; erro de rede; claro/escuro; tela pequena e desktop. Use ambientes e dados autorizados, sem criar registros de teste em produção.
