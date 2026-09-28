# IA Operacional conversacional — 2026-09-28

## Uso
IA Operacional → Perguntar à IA → Conversar e analisar. Conversa em português, histórico dos últimos 10 trechos, perguntas de produção, gargalos, qualidade, liderança, cálculos e temas gerais. Os atalhos iniciam ideias, debates e planos de ação. Para relatórios e ações existentes, use Comandos e relatórios: o executor legado não foi alterado.

Para analisar registros, ative Consultar dados da operação e selecione explicitamente setor, célula opcional e período. Hoje/ontem/últimos N dias na pergunta têm precedência sobre o seletor, até 31 dias. Cada pergunta relê o Supabase. Fontes, período, limites de cobertura e falhas ficam disponíveis na resposta. Sem dados suficientes, a orientação é conceitual; não é permitido inventar produção, OEE/FPY, causalidade ou previsões quantitativas.

## Arquitetura e segurança
`wrangler.jsonc` adiciona um Worker somente para `/api/copilot/*`, binding `AI`, dois limitadores e fallback `ASSETS` para preservar a aplicação. Não modifica a coleta, migrações, RLS, metas ou produção armazenada. O servidor verifica o JWT no Supabase Auth e lê o perfil ativo autorizado com o JWT do próprio usuário. Não usa `service_role`. URLs de banco/provedor são fixas. Perfil enviado pelo cliente é ignorado.

O escopo cruza `sector_profiles`, `sector_cells`, células permitidas do perfil e filtro solicitado. Registros legados usam nomes de célula, sem coluna de setor: vínculos compartilhados/nomes duplicados visíveis são recusados e transferências históricas precisam de validação. A autorização continua sujeita à RLS existente; não amplia permissões. Limite de 50 células e 4.000 registros por tabela. Tabelas consultadas: `production_entries`, `production_daily_goals`, `occurrences`, `quality_nonconformities`. Consultas paginadas não são snapshot transacional. Não misturar unidades, somar etapas como peças únicas, duplicar metas diárias ou contar retrabalho como produção nova. Metas mostradas são as registradas em `production_daily_goals`, não uma promessa de equivalência a toda configuração de calendário do Painel.

O modo conversacional não tem ferramentas de escrita. Modelo só produz texto; ações seguem pelo fluxo legado. HTML é ignorado, imagens externas bloqueadas e links limitados a HTTPS. Histórico em memória é limpo ao trocar usuário/escopo. Perguntas e resumos são registrados no mecanismo existente de auditoria do cliente; falhas são mostradas e isso não constitui auditoria obrigatória de toda chamada direta ao endpoint.

## Modelo, cotas e atualidade
Modelo padrão: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, configurável por `COPILOT_MODEL` no servidor. Workers AI consome a cota/plano da conta; não é ilimitado nem implica mudança de plano. Saídas limitadas a 1.600 tokens; perguntas a 4.000 caracteres; corpo HTTP a 24 KB. Limitadores 6 consultas/minuto/usuário e 120/minuto/IP, por localização Cloudflare; não são limite global de faturamento. Cotas/limites de gasto devem ser acompanhados na conta do provedor. Um IP compartilhado por muitos usuários pode precisar de ajuste. Falta de binding falha fechada, sem inferência.

Conversa normal utiliza o conhecimento do modelo e, quando solicitados, registros recentes. Não equivale a pesquisa atual na internet. O botão Pesquisar web depende do secret servidor `OPENAI_API_KEY`; modelo opcional `OPENAI_SEARCH_MODEL` (padrão `gpt-4.1-mini`). Configurar pelo painel Cloudflare ou `npx wrangler secret put OPENAI_API_KEY`, nunca em `VITE_*`, GitHub ou chat. A API externa pode ter cobrança própria. Nenhuma chave foi criada/inserida por esta implementação.

Pesquisa externa envia somente a pergunta explícita, sem histórico ou snapshot da fábrica, usa `store: false`, exige chamada de pesquisa concluída e citações HTTPS. Não inclua informação privada na pergunta pública. O botão permanece desabilitado sem configuração. Status “configurado” verifica bindings/secrets presentes, não garante saldo, validade da chave ou disponibilidade do modelo.

## Validação e publicação
`node --test tests/ai/copilot.node-check.mjs` cobre autenticação, escopo, privacidade, unidades, metas, reprocessamento, datas brasileiras, cotas, entrada inválida, erros e pesquisa com fontes. A CI adicional executa testes da interface, regressão do executor legado, lint, Vite build e dry-run Wrangler. Os testes usam dados sintéticos e provedores simulados: não representam homologação com sessão real, medições de latência ou benchmark do modelo.

A implantação depende da integração Git da conta Cloudflare publicar o commit aprovado. GitHub Pages publica só o frontend e acessa o endpoint fixo do Worker de produção. O ambiente isolado de testes não encaminha seus tokens ao Worker de produção. Após publicar, validar com usuário autorizado: pergunta geral; continuação de debate; dados do setor correto; negativa fora do escopo; indisponibilidade; modo legado; claro/escuro e celular. Sem sessão, `/api/copilot/status` deve responder 401 em JSON com a versão, nunca fornecer dados. Isso prova rota/autenticação, não inferência autenticada.

Referências de implementação:
- https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/
- https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- https://developers.cloudflare.com/workers/static-assets/routing/worker-script/
- https://developers.openai.com/api/docs/guides/tools-web-search
