---
name: copilot-leoflow
description: Como o Copilot Industrial do Leo Flow funciona (gpt-oss-120b grátis no Workers AI, receitas sem IA para buscas claras e para quando a cota acaba, bateria de perguntas reais) e como incluir ou alterar uma pesquisa do sistema como ferramenta. Use ao mexer em worker/copilot*.mjs, nas respostas do Copilot ou quando uma pergunta do Copilot vier errada.
---

# Copilot Leo Flow

## Arquitetura

1. **Atalhos sem IA, no app** (`src/lib/assistant/leoAssistant.js`, `src/lib/ai/*Service.js`): comandos diretos (lote, pedido, peça por código) são respondidos pelas buscas do sistema, sem gastar cota. Mantenha-os: são grátis e instantâneos.
2. **Worker `ac-prod2`** (`worker/copilot.mjs`): autentica o usuário (JWT do Supabase) e decide a rota com `planRoute` (`worker/copilot-recipes.mjs`):
   - **receita** (sem IA): consulta clara de um assunto só, sem pedido de análise;
   - **consulta**: comandos de busca já tratados pelo atalho de consulta (`consultationNavigationAnswer`);
   - **agente**: o resto (análise, comparação, causa, conceito, conversa).
3. **Agente** (`worker/copilot-agent.mjs`): o modelo recebe as ferramentas e decide quais chamar, com até 8 passos (`MAX_STEPS`) e até 3 ferramentas por passo. No último passo, `tool_choice: 'none'` força a resposta final.
4. **Modelo** (`worker/copilot-models.mjs`): só `@cf/openai/gpt-oss-120b` com `reasoning_effort: 'low'`. **Não há modelo pago** (o Gemini foi retirado em 06/12/2026; um segredo `GEMINI_API_KEY` que sobrar é ignorado).
   - Cota grátis esgotada (erro **3036**): 429 com `QUOTA_MESSAGE` (volta às 21h, 00:00 UTC). O Worker guarda o dia e não chama de novo até virar.
   - Erro passageiro (3040, 3043, 3007, 5xx, timeout, capacidade): tenta de novo uma vez.

## Receitas sem IA (`worker/copilot-recipes.mjs`)

Respostas montadas direto das mesmas ferramentas do agente (`toolData`), exatas e instantâneas, com tabela e gráfico, `provider: 'sistema'`, `review: 'exato'`, `mode: 'recipe'`.

- Assuntos (`TOPICS`, nesta ordem): etiquetas, peça (código de 8 dígitos), busca de peças (descrição/medida), lotes, reposições, alertas, composição (lote/pedido/carga), movimentações (coleta), produção.
- `matchRecipe(pergunta, { mode })`:
  - `first` (antes da IA): só um assunto, sem palavras de análise (`DEEP`, `asksForAnalysis`), sem mês ou "semana passada".
  - `fallback` (IA fora do ar: cota ou erro): até 2 assuntos; a resposta começa com o aviso "⚡ A cota gratuita de IA de hoje acabou…".
  - Nunca: conceitos (`CONCEPT`: "o que é", 5W2H, PDCA…) nem pedidos de escrita (`WRITE`: apagar, cancelar, aprovar, dar baixa…). O Copilot não grava nada.
- Sem receita e sem IA: 429 com `RECIPE_HINTS` (o que continua funcionando sem IA).
- Decisão do dono do sistema (06/12/2026): consultas claras vão para a receita e não gastam cota; antes (30/11) toda pergunta em linguagem natural ia ao agente.

## Dados reais (formatos que já confundiram o Copilot)

- `production_entries.approval_status` vem como **`valid`** (e `cancelled`). `summarize` conta `COUNTED_APPROVAL` (`valid`, `approved`…); contar só `approved` zera a produção.
- Unidades: `pieces`, `meters`, `sheets`, `covers` (mostre com `metricUnit`). Turnos: "1º Turno", "2º Turno".
- Códigos: lote geral 5 dígitos; pedido e `lot_code` 6; carga 6; peça 8 (zeros à esquerda).
- `replacement_orders.status`: `requested` e `completed`. `alert_logs`: severidade `critical`/`high`/`warning` e `resolved`.

## Tela e roteamento (decisões do dono do sistema)

- **Nunca pesquisar na internet** (evitar ataques): a tela não oferece a opção, o app envia `webSearch: false` e o Worker recusa o contrário. Não reintroduza.
- A IA Operacional consulta sempre os dados do sistema no setor aberto.
- Toda resposta tem Copiar e Compartilhar (`AnswerActions`). IA flutuante: "..." enquanto pensa; bolinha verde só com resposta ainda não vista.

## Camadas de confiança (`answerWithAgent`)

1. **Resposta vazia** com dados consultados: o mesmo modelo responde de novo, sem ferramentas, só com os dados já lidos.
2. **Conferência de números, sem IA:** `unsupportedFigures` exige que códigos com 5 dígitos ou mais e percentuais citados existam nos dados das ferramentas, na pergunta ou no histórico (somas e diferenças são permitidas). Se falhar, o mesmo modelo refaz uma vez, sem ferramentas.
3. Se ainda faltar respaldo: aviso "⚠️ Confira: … não foi encontrado nos dados consultados" (`review: 'divergente'`).

## Regra de custo (decisão do dono do sistema)

- A conta do Cloudflare é **Workers Free**: o Workers AI nunca cobra; ao passar da cota (10 mil neurons/dia), só devolve o erro 3036.
- **Nenhum provedor pago.** Não reintroduza Gemini, OpenAI ou outro sem pedido explícito do dono.
- Nunca mude para um modelo da lista "requires Workers Paid" nem ative o Workers Paid sem pedido explícito.
- Cada pergunta ao agente gasta ~900 neurons (~11 por dia). Prompt e descrições curtos (`systemPrompt`, `agentToolsPrompt`, `TOOLS`) rendem mais perguntas; receitas não gastam nada.
- Freio de uso: 6 perguntas por minuto por usuário e 120 por minuto por IP.

## Descoberta automática (todo o sistema)

A função `copilot_discover_v1` lê o catálogo do Postgres na hora da pergunta. **Tabela, visão ou função nova aparece para o Copilot assim que a migração é aplicada, sem editar o Worker.**

Para aparecer:
- Tabela com RLS ligado (ou visão `security_invoker`) e `select` para `authenticated`.
- Função em `public`, com `execute` para `authenticated`, parâmetros nomeados e nome que não comece com verbo de escrita (`create_`, `update_`, `set_`, `process_`…). Prefira nomes de leitura (`get_`, `list_`, `search_`).
- Para o modelo entender melhor, descreva na própria migração: `comment on function public.get_x_v1(...) is 'O que responde, em português';`.

Ficam de fora, no banco e no Worker, nomes e colunas de senha, token, credencial, sessão, e-mail, telefone e integrações (`worker/copilot-discovery.mjs` repete o filtro). A segurança de escrita não depende de nomes: tudo é chamado por **GET**, que o PostgREST executa em transação somente leitura.

## Ferramentas atuais

| Ferramenta | Fonte (sempre com JWT do usuário e `x-client-info` do setor) |
|---|---|
| `consultar_dados` / `agrupar_dados` | Catálogo principal (`worker/copilot-catalog.mjs`) ou qualquer tabela achada pela descoberta. `agrupar_dados` lê até 5.000 linhas e avisa se for parcial |
| `cruzar_lote_pedido_carga` | `worker/copilot-composition.mjs`. **A peça se liga ao pedido por `lot_id` → `production_lots`** (`order_number` na peça costuma ser nulo); carga em `pcp_order_load_assignments` (lote importado + pedido) |
| `abrir_peca` | Busca a peça e devolve a ação `open_piece_detail` (desenho, 3D, roteiro), aberta pelo app com as permissões do usuário |
| `preparar_etiquetas` | Só devolve a ação `open_labels`; `ChatLabelsDialog` carrega a consulta no app, o usuário escolhe as peças, imprime/baixa etiquetas e confirma reposição (com permissão). O Worker nunca grava |
| `descobrir_sistema` / `consultar_funcao` | `copilot_discover_v1` + a RPC achada (GET) |
| `consultar_producao` | `loadSnapshot` (`production_entries`, metas, paradas, não conformidades). Período: `dias`, `ontem` ou `de`/`ate` (AAAA-MM-DD, até 31 dias, sem datas futuras; `explicitRange`) |
| `buscar_pecas` | RPC `search_mobile_pieces_v1` (GET) |
| `listar_lotes_em_andamento` | RPC `list_order_consultation_lots_v1` (GET, STABLE) + `promob_import_batches` |
| `ultimas_movimentacoes` | Bipagens (janelas de tempo) e apontamentos recentes |
| `planejar_ferias` | Gerador de férias do sistema; devolve o botão da proposta |
| `montar_grafico` | Gráfico a partir dos dados já consultados |

As ferramentas são oferecidas quando há um setor válido.

## Como incluir uma pesquisa

Normalmente **não precisa**: a descoberta automática já cobre. Crie uma ferramenta própria só quando a consulta precisar de tratamento no servidor (janelas de tempo, junção, resumo):

1. A fonte precisa ser **só leitura**: tabela ou RPC chamada por GET. O teste `mockFetch` reprova qualquer método diferente de GET no banco.
2. Adicione a definição em `TOOLS` (`worker/copilot-agent.mjs`), com nome em português, `description` curta dizendo **quando** usar e parâmetros com `description`.
3. Implemente o ramo em `toolData` (devolve o objeto; `runTool` trunca em texto para o modelo). Devolva um JSON compacto em português e um campo `erro` quando a leitura falhar ("não representa zero").
4. Cite a ferramenta em `agentToolsPrompt()` (`worker/copilot-core.mjs`).
5. Se for uma consulta clara que dispensa IA, crie também a receita em `copilot-recipes.mjs`.
6. Inclua perguntas na bateria (`tests/ai/copilot-battery.mjs`) e os fatos fictícios em `tests/ai/copilot-fixtures.mjs`.

## Bateria de perguntas reais

- `tests/ai/copilot-battery.mjs`: perguntas e tarefas de usuário em português, cada uma com `rota` esperada, `ferramentas`, fatos esperados (`espera`), receita de `reserva` e `grafico`.
- `tests/ai/copilot-fixtures.mjs`: banco **fictício** (mini PostgREST e RPCs). O repositório é público: nunca coloque dados reais nem nomes de pessoas.
- Sem IA (CI, custo zero): `node --test tests/ai/copilot-battery.node-check.mjs tests/ai/copilot.node-check.mjs tests/ai/copilot-web.node-check.mjs`. Confere a rota, as respostas das receitas e a reserva com a cota esgotada.
- Ao vivo (gasta a cota grátis do dia): workflow `copilot-live-battery.yml`, só por `workflow_dispatch` ou push para um ramo `claude/copilot-live-*`. Rode fora do turno e com limite (`LIVE_LIMIT`, padrão 12). O Copilot roda num Worker de teste em `wrangler dev` no próprio runner (`tests/ai/copilot-live-worker.mjs` + `tests/ai/wrangler.live.jsonc`; nada é publicado) e usa a ligação AI da conta com o mesmo `CLOUDFLARE_API_TOKEN` da publicação (a API REST do Workers AI exigiria a permissão "Workers AI: Read", que esse token não tem). O resumo do job mostra cada resposta, as ferramentas usadas, os tokens e os neurons estimados.

## Quando uma resposta do Copilot vier errada

- Veja a rota (`planRoute`): caiu numa receita, no atalho de consulta (leoAssistant/aiConsultationSearchService) ou no agente?
- Veja se a ferramenta certa existe e se a `description` dela deixa claro quando usá-la. A maioria dos erros de escolha se resolve na descrição.
- Resultados maiores que 6000 caracteres são truncados (`MAX_TOOL_RESULT`). Resuma no servidor, não no prompt.
- Transforme a pergunta errada num item da bateria antes de corrigir.

## Configuração no Cloudflare

- Binding `AI` (já existe em `wrangler.jsonc`). Nada mais é preciso.
