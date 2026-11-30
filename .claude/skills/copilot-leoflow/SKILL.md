---
name: copilot-leoflow
description: Como o Copilot Industrial do Leo Flow funciona como agente (gpt-oss-120b no Workers AI, Gemini como reserva paga) e como incluir ou alterar uma pesquisa do sistema como ferramenta. Use ao mexer em worker/copilot*.mjs, nas respostas do Copilot ou quando uma pergunta do Copilot vier errada.
---

# Copilot Leo Flow como agente

## Arquitetura

1. **Atalhos sem IA, no app** (`src/lib/assistant/leoAssistant.js`, `src/lib/ai/*Service.js`): perguntas diretas (lote, pedido, peça por código) são respondidas pelas buscas do sistema, sem gastar cota. Mantenha-os: são grátis e instantâneos.
2. **Worker `ac-prod2`** (`worker/copilot.mjs`): autentica o usuário (JWT do Supabase) e trata comandos de consulta. O restante vai para o agente.
3. **Agente** (`worker/copilot-agent.mjs`): o modelo recebe as ferramentas e decide quais chamar, com até 8 passos (`MAX_STEPS`) e até 3 ferramentas por passo. No último passo, `tool_choice: 'none'` força a resposta final.
4. **Modelos** (`worker/copilot-models.mjs`):
   - Principal: `@cf/openai/gpt-oss-120b` com `reasoning_effort: 'low'`.
   - Reserva: Gemini (`GEMINI_MODEL`, padrão `gemini-3.5-flash-lite`) quando o Workers AI devolve o erro **3036** (cota grátis diária de 10 mil neurons esgotada) e como segunda opinião (ver abaixo).
   - Sem a chave do Gemini, o usuário recebe a mensagem de cota (`QUOTA_MESSAGE`), que diz que a IA volta às 21h (00:00 UTC).

## Tela e roteamento (decisões do dono do sistema, 30/11/2026)

- **Nunca pesquisar na internet** (evitar ataques): a tela não oferece a opção, o app envia `webSearch: false` e o Worker recusa o contrário. Não reintroduza.
- A IA Operacional consulta sempre os dados do sistema no setor aberto.
- Pergunta em linguagem natural vai ao agente (`routeToAgent` em `shared/consultationSearchIntent.mjs`); o atalho sem IA fica para comandos de busca, medidas de uma peça por código, cumprimentos e navegação.
- Toda resposta tem Copiar e Compartilhar (`AnswerActions`). IA flutuante: "..." enquanto pensa; bolinha verde só com resposta ainda não vista.

## Camadas de confiança (`answerWithAgent`)

1. **Conferência de números, sem IA:** `unsupportedFigures` exige que códigos com 5 dígitos ou mais (lote, pedido, peça) e percentuais citados na resposta existam nos dados das ferramentas, na pergunta ou no histórico. Somas e diferenças calculadas a partir dos dados são permitidas. Se a conferência falhar, o mesmo modelo refaz uma vez, sem ferramentas.
2. **Segunda opinião do Gemini (só com `GEMINI_API_KEY`):** o Gemini refaz a pergunta inteira, com as ferramentas, quando o gpt-oss tropeça: erro passageiro do Workers AI (capacidade, timeout), resposta vazia, limite de passos ou números ainda sem respaldo depois de refazer. A resposta sai com `review: 'segunda_opiniao'` e `reviewReason`.
3. **Sem Gemini:** a resposta sai com o aviso "⚠️ Confira: … não foi encontrado nos dados consultados" (`review: 'divergente'`).
4. Erros de acesso, escopo ou setor (HttpError) **nunca** vão para o Gemini.

## Regra de custo (decisão do dono do sistema)

- A conta do Cloudflare é **Workers Free**: o Workers AI nunca cobra; ao passar da cota, só devolve o erro 3036.
- O Gemini usa conta paga, **sem teto diário** (decisão do usuário em 29/11/2026). O único freio é o limitador já existente: 6 perguntas por minuto por usuário e 120 por minuto por IP.
- Nunca mude para um modelo da lista "requires Workers Paid" nem ative o Workers Paid sem pedido explícito.
- Erros passageiros do Workers AI (capacidade 3040, timeout) acionam a segunda opinião do Gemini, se houver chave; a cota esgotada (3036) também. Erros de acesso nunca.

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
| `consultar_producao` | `loadSnapshot` (`production_entries`, metas, paradas, não conformidades) |
| `buscar_pecas` | RPC `search_mobile_pieces_v1` (GET) |
| `listar_lotes_em_andamento` | RPC `list_order_consultation_lots_v1` (GET, STABLE) + `promob_import_batches` |
| `ultimas_movimentacoes` | Bipagens (janelas de tempo) e apontamentos recentes |
| `montar_grafico` | Gráfico a partir dos dados já consultados |

As ferramentas são oferecidas quando há um setor válido.

## Como incluir uma pesquisa

Normalmente **não precisa**: a descoberta automática já cobre. Crie uma ferramenta própria só quando a consulta precisar de tratamento no servidor (janelas de tempo, junção, resumo):

1. A fonte precisa ser **só leitura**: tabela ou RPC chamada por GET. O teste `mockFetch` reprova qualquer método diferente de GET no banco.
2. Adicione a definição em `TOOLS` (`worker/copilot-agent.mjs`), com nome em português, `description` dizendo **quando** usar e parâmetros com `description`.
3. Implemente o ramo em `runTool`. Devolva um JSON compacto em português e um campo `erro` quando a leitura falhar ("não representa zero").
4. Cite a ferramenta em `agentToolsPrompt()` (`worker/copilot-core.mjs`).
5. Teste em `tests/ai/copilot.node-check.mjs`, simulando `AI.run` para pedir a ferramenta e depois responder. Rode:
   `node --test tests/ai/copilot.node-check.mjs tests/ai/copilot-web.node-check.mjs`

## Quando uma resposta do Copilot vier errada

- Veja se a pergunta caiu num atalho sem IA (leoAssistant/aiConsultationSearchService) antes de culpar o modelo.
- Veja se a ferramenta certa existe e se a `description` dela deixa claro quando usá-la. A maioria dos erros de escolha se resolve na descrição.
- Resultados maiores que 6000 caracteres são truncados (`MAX_TOOL_RESULT`). Resuma no servidor, não no prompt.

## Configuração no Cloudflare

- Binding `AI` (já existe em `wrangler.jsonc`).
- Segredo `GEMINI_API_KEY`: o dono do sistema configura com `npx wrangler secret put GEMINI_API_KEY`. Nunca grave a chave em arquivo nem em variável comum.
- Opcional: a variável `GEMINI_MODEL` troca o modelo de reserva.
