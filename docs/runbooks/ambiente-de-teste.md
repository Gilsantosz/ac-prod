# Ambiente de teste (teste.leoflow.net)

Regra desde 15/12/2026: toda mudança passa primeiro pelo ambiente de teste. A produção (leoflow.net) só recebe o que foi validado lá.

| | Teste | Produção |
|---|---|---|
| Site | https://teste.leoflow.net (Worker `ac-prod2-teste`, `wrangler.teste.jsonc`) | https://leoflow.net (Worker `ac-prod2`, `wrangler.jsonc`) |
| Banco | Supabase `capacity-test` (`smnsihksrhzbkhcbdjfu`) | Supabase na Hostinger (`srv2241651.hstgr.cloud`) |
| Build | `VITE_APP_ENVIRONMENT=teste` | sem essa variável |

O build de teste fixa o banco de teste em `src/lib/runtimeEnvironment.js`. Nem `?ambiente=producao` nem o armazenamento do navegador levam esse site à produção. A faixa "AMBIENTE DE TESTE" fica sempre na tela. A IA, o WhatsApp e os segredos de envio da produção não existem nele.

## Caminho de uma mudança

1. **PR aberto:** `publicar-teste.yml` gera o build do último commit do PR e publica em teste.leoflow.net. O site mostra o último PR publicado; PR em rascunho, de fora do repositório ou do dependabot não publica.
2. **Banco:** se o PR tem migração, ela é aplicada **primeiro no banco de teste**.
3. **Validação:** o responsável testa em teste.leoflow.net. Aprovado, o PR recebe a etiqueta `validado-no-teste`. Commit novo derruba a etiqueta (`validacao-teste.yml`) e pede nova validação.
4. **Produção:** migração aplicada na Hostinger, com aprovação, e depois o merge. `scripts/deploy-leoflow-gated.mjs` só publica se o PR do commit tiver a etiqueta e se o último commit dele tiver sido publicado no teste (`scripts/assert-validado-no-teste.mjs`). Sem isso a publicação para e o site fica na versão anterior.

Atenção: as Edge Functions da Hostinger são atualizadas a partir da `main` fora do turno (`docs/migracao-hostinger.md` §4.5). A trava acima protege o site; para as funções, a proteção é não mesclar sem a etiqueta.

## Publicar manualmente no teste

```bash
VITE_APP_ENVIRONMENT=teste VITE_CONSULTATION_PAGING_V2=true VITE_DURABLE_FILE_JOBS_V1=true npm run build
npx wrangler deploy --config wrangler.teste.jsonc
```

## Igualar o banco de teste à produção

Feito em 15/12/2026 (estrutura até `20261212160000`). Repita quando os dois se afastarem; no dia a dia basta aplicar cada migração nova primeiro no teste.

1. **Estrutura**, sem dados, do servidor da produção: `pg_dump --schema-only --no-owner --no-publications --no-subscriptions`, sem os esquemas da plataforma (`auth`, `storage`, `realtime`, `extensions`, `vault`, `cron`, `pgmq`, `net`, `supabase_migrations`...).
2. **Cadastros de funcionamento**: `pg_dump --data-only -t ...` só das tabelas de configuração (células, máquinas, metas, regras, motivos, marcadores de versão). Nunca pessoas, usuários, contatos, pedidos, segredos ou integrações (`pcp_integration_settings`, `internal_edge_secrets`, `telegram_*`, `whatsapp_*`, `hr_*` de pessoas).
3. **Extras**: políticas de `storage`/`realtime`, buckets, tabelas do Realtime e agendamentos do `pg_cron` que não chamam a internet.
   Inclua os **dados-semente que vêm em migrações** e moram no esquema `private`, como `private.manual_daily_report_catalog` (32 linhas do relatório manual, `20261022151420`). Sem ele, salvar o relatório manual responde `MANUAL_REPORT_INVALID` (achado de 20/12/2026; para repor: `scripts/ambiente-teste/semear-catalogo-relatorio-manual.sql`). Arquivo de produção, relatórios agendados e WhatsApp ficam fora do teste.
4. `scripts/ambiente-teste/montar-carga.py` junta tudo, troca os endereços da produção pelos do teste e apaga "criado por". Ensaie num Postgres descartável (`public.ecr.aws/supabase/postgres`).
5. `receber-carga.sql` abre a porta temporária no banco de teste, `enviar-carga.mjs` envia as partes e devolve o sha256. Execute tudo num único `do $$ ... execute ... $$` que confere o sha256, e depois remova a porta.

Os esquemas anteriores não são apagados: viram `capacity_archive_*_<data>`. Os ensaios de carga de 2026 (`docs/performance/`) usavam os dados que agora estão em `capacity_archive_*_20261215`.

## Acesso

Administrador de teste: `teste@leoflow.net` (LSM e CS), criado por `scripts/ambiente-teste/criar-usuario.sql`. A senha não fica no repositório, que é público. O lote fictício `TESTE001` (40 peças) foi importado pela tela do PCP.

## Limites conhecidos

- Edge Functions: `admin-users` e `promob-import-xml` foram igualadas à `main` em 15/12/2026. As demais são de outubro de 2026 (relatórios, backups, Google Drive, WhatsApp); publique a que for mudar antes de validar, com o "sim" do responsável: `npx supabase functions deploy <nome> --project-ref smnsihksrhzbkhcbdjfu --use-api --yes`. Nunca use esse comando com outro projeto.
- Não envie relatórios a contatos reais a partir do teste: o envio manual não foi verificado lá.
- Copilot/IA, WhatsApp e relatórios agendados não funcionam no teste, de propósito.
- Ensaio de carga: `docs/runbooks/ensaio-de-carga.md`.
- O banco de teste é um banco-ramo do projeto Supabase antigo. Apagar o projeto `uozuzdfvnufsjsonswag` apaga também o ambiente de teste.
