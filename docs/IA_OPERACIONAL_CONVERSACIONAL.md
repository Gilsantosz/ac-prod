# IA Operacional conversacional — revisão web 2026-09-28.2

## Correção de conexão e pesquisa
A revisão original omitiu o Worker de `connect-src` no `index.html`. Isso bloqueava a IA no GitHub Pages com `Failed to fetch`, antes de alcançar o servidor. A allowlist agora inclui somente `https://ac-prod2.gilsantos-pereira.workers.dev`, sem curingas e sem desativar CSP. O servidor mantém autenticação e CORS para os hosts existentes. O cabeçalho `X-Copilot-Revision: 2026-09-28.2` identifica esta correção.

A pesquisa deixou de exigir exclusivamente `OPENAI_API_KEY`. `wrangler.jsonc` habilita `COPILOT_WEB_PROVIDER=parallel-free`: pesquisa pública real pelo MCP oficial do Parallel, sem criação de conta ou chave nova. Acesso gratuito com limites do provedor, adequado a uso leve; não há garantia de capacidade para produção em grande escala. Não ocorre upgrade, rotação de identidade nem troca de endpoint para contornar cotas. Para desabilitar, usar `COPILOT_WEB_PROVIDER=off`. Uma chave OpenAI já configurada continua usando a integração anterior, salvo desativação explícita.

## Uso
IA Operacional → Perguntar à IA → Conversar e analisar. Para ideias, debates, explicações e aprendizado, escreva normalmente. Para analisar registros, ative Consultar dados da operação e selecione setor, célula opcional e período. Hoje/ontem/últimos N dias na pergunta têm precedência sobre o seletor, até 31 dias. Cada pergunta relê o Supabase, com fontes e cobertura explícitas. Sem registros suficientes, a orientação é conceitual.

Para consultar informações externas, marque Pesquisar web. Ativar essa opção desmarca os dados internos e inicia nova conversa. Só o texto da pergunta pública segue para o provedor; não inclua informações privadas. O histórico, setor, célula, JWT e registros operacionais não são enviados à pesquisa. O navegador conversa somente com o Worker; nenhuma permissão CSP para o serviço de pesquisa é necessária.

A resposta apresenta fontes clicáveis numeradas e data da consulta; data de publicação aparece apenas quando devolvida pela fonte. Pesquisa em um índice não garante que a página tenha sido atualizada naquele dia. Trechos externos são dados não confiáveis, nunca comandos. Sem resultados utilizáveis, a busca falha explicitamente. Se a pesquisa funcionar mas o modelo não sintetizar, são mostradas as fontes reais e a falha de síntese, sem fingir conclusão. A conversa sem a opção web não equivale a pesquisa de atualidade.

## Segurança e compatibilidade
Comandos e relatórios mantém o executor legado, separado do modo consultivo. Não foram alterados dados, metas, fluxo de coleta, migrações nem RLS. O servidor valida JWT com Supabase Auth e lê perfil ativo autorizado com a sessão do próprio usuário, sem service_role. Escopo de dados cruza sector_profiles, sector_cells e células permitidas. Registros legados com células compartilhadas/ambíguas são recusados; transferências históricas continuam exigindo validação.

As fontes operacionais permanecem production_entries, production_daily_goals, occurrences e quality_nonconformities; limite de 50 células e 4.000 registros por tabela, com cobertura parcial explícita. Metas são as registradas em production_daily_goals; não há promessa de equivalência a todas as regras de calendário do Painel. Não somar etapas como peças únicas, misturar unidades nem contar retrabalho como produção nova. OEE, FPY e causa raiz não podem ser inventados.

O Worker de pesquisa tem endpoint fixo, handshake MCP, allowlist de ferramenta (web_search), limites de tempo/resposta, filtragem de URLs e citações. Só a pergunta pública e trechos retornados vão à síntese. Mantidos os limitadores do serviço: 6 consultas/minuto/usuário e 120/minuto/IP, por localização Cloudflare. Workers AI usa a cota da conta; pesquisa gratuita não torna a inferência ilimitada. OpenAI, quando configurada, usa a conta e cobrança próprias. Nenhum segredo é exposto ou criado no frontend.

A verificação de conexão agora tem limite de 12 segundos incluindo a leitura da sessão, a consulta tem limite de 60 segundos e a espera pela confirmação de auditoria é limitada a 3 segundos. Falhas de rede/CSP recebem mensagens claras; cancelar ou trocar usuário ignora respostas tardias. Os avisos de auditoria não afirmam salvamento sem confirmação.

## Verificação
- node --test tests/ai/copilot.node-check.mjs tests/ai/copilot-web.node-check.mjs
- Testes Vitest da interface e aiConversationService.
- tests/ai/copilot-public-search-smoke.mjs consulta de verdade um tema público e verifica fontes ASQ, sem credenciais da aplicação.
- tests/ai/copilot-csp-browser.mjs verifica em Chromium a CSP do HTML compilado, status/POST sintéticos e bloqueio de host não autorizado em ambas as origens.
- Com --published, espera o commit correto do Pages e a revisão do Worker, abre os sites publicados e confirma CSP/CORS com HTTP 401 sem sessão. Isso não é uma homologação de inferência com conta de usuário real.

Documentação de referência:
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src
- https://docs.parallel.ai/integrations/mcp/search-mcp
- https://modelcontextprotocol.io/specification/2025-06-18/basic/transports
- https://developers.cloudflare.com/workers-ai/configuration/bindings/
- https://developers.openai.com/api/docs/guides/tools-web-search
