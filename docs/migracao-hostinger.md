# Migração do Supabase gerenciado para o Supabase self-hosted na Hostinger

Roteiro operacional da migração do projeto `uozuzdfvnufsjsonswag` (Supabase gerenciado, sa-east-1) para o VPS Hostinger KVM 4
(ID 2241651, Campinas, IPv4 `189.12.103.2`). Branch `claude/migracao-hostinger`; o kit está em `infra/hostinger/`.

Legenda: **[SESSÃO]** = a sessão de nuvem que opera o servidor executa; **[USUÁRIO]** = só você pode fazer;
**A CONFIRMAR** = não foi possível verificar daqui; vem sempre com o comando que confirma.
Estimativas de duração são palpites até o ensaio medir de verdade.

## 1. Regras de ouro

1. A origem (projeto gerenciado) só sofre três mudanças, todas reversíveis: a role temporária `lf_migrator` (somente leitura), o
   congelamento da virada e os jobs do pg_cron desativados. Nada de pausar, apagar, rebaixar plano ou rotacionar chave da origem
   durante pelo menos uma semana depois da virada.
2. Primeiro um ensaio completo com os dados reais; a virada só começa com o ensaio verde.
3. Nenhum segredo vai para o repositório nem para o `post-install.sh` (ele fica salvo na conta da Hostinger, legível pela API).
   As chaves novas são geradas no próprio servidor; os valores que só você tem entram por job (seção 4.4).
4. Nenhuma porta de banco (5432/6543) nem gateway/pg-meta/Studio fica pública. Só 22, 80 e 443; Postgres e pooler escutam em
   `127.0.0.1`; `leoflow ports` audita (o Docker publica portas por cima do ufw).
5. Cada fase termina num GO/NO-GO escrito (seção 5). Dúvida vira NO-GO e o app continua na origem.
6. Rollback para o gerenciado garantido até **seg 07/12 06:00 (BRT)** e depois dele (origem intacta por 7+ dias). Seção 10.

## 2. Fatos e premissas

| Item | Valor | Fonte |
|---|---|---|
| Origem | PG 17.6, 6,9 GB, 13 usuários, 53.472 objetos / 2,9 GB no Storage, 22 jobs pg_cron, 13 segredos no Vault, 33 Edge Functions (25 pastas mais `_shared` no repositório) | pedido do coordenador; `supabase/functions` |
| Destino | KVM 4: 4 vCPU, 16 GB, 200 GB NVMe, Ubuntu 24.04, firewall Hostinger já ativo em 22/80/443 | pedido do coordenador |
| Self-hosted | pasta `docker/` do `supabase/supabase` na tag `self-hosted/v0.8.6` (commit fixado em `VERSIONS`); Postgres `supabase/postgres:17.6.1.136` (mesma major da origem, exigência do `pg_restore`) | `infra/hostinger/VERSIONS` |
| Operação | sem SSH (porta 22 bloqueada para a sessão): API da Hostinger (post-install, recreate, firewall, Docker Manager com `content` e `environment` de até 8192 caracteres e 300 linhas de log) | pedido do coordenador |
| Repositório | privado: o servidor não baixa nada dele; o kit viaja dentro do `post-install.sh` (tar.xz em base64, 40 KB de 48 KB) | `build-post-install.sh` |

Referências oficiais: [Self-Hosting com Docker](https://supabase.com/docs/guides/self-hosting/docker),
[Edge Functions self-hosted](https://supabase.com/docs/guides/self-hosting/self-hosted-functions) (A CONFIRMAR a URL exata),
[Restaurar projeto da plataforma em self-hosted](https://supabase.com/docs/guides/self-hosting/restore-from-platform) (A CONFIRMAR a URL),
[pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html), [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html),
[papéis predefinidos](https://www.postgresql.org/docs/17/predefined-roles.html) (`pg_read_all_data`),
[arquivamento contínuo](https://www.postgresql.org/docs/17/continuous-archiving.html), [Caddy HTTPS automático](https://caddyserver.com/docs/automatic-https),
[R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/), [rclone S3](https://rclone.org/s3/), [age](https://github.com/FiloSottile/age).

## 3. Arquitetura-alvo

```text
Internet --443/80--> Caddy (Let's Encrypt, único serviço com porta pública além do SSH)
                       |-- /auth/v1 /rest/v1 /graphql/v1 /realtime/v1 /storage/v1 /functions/v1 --> gateway Envoy 127.0.0.1:8000
                       |-- /_lf/sql (sqlgate; desligado por padrão, token + TTL) --> pg-meta /query (role postgres)
                       |-- /healthz ; qualquer outro caminho: 404 (sem Studio, sem /mcp)
gateway --> auth(GoTrue) | rest(PostgREST) | realtime | storage (arquivos em volumes/storage) | edge-runtime (functions)
db: supabase/postgres 17.6 (sem porta publicada) <- supavisor 127.0.0.1 | WAL arquivado em /opt/leoflow/wal-spool
cron do host: wal-ship (1 min) | monitor (5 min) | backup diário 03:10, base física dom 04:30, storage 02:30, restore-test dia 2
Cloudflare R2 (bucket privado): daily/ base/ monthly/ wal/ storage/ ; pacote de segredos criptografado com age
```

## 4. Como a sessão opera um servidor sem SSH

### 4.1 Jobs `lf-*` (único jeito de executar comandos no host)

O modelo está em `infra/hostinger/jobs/lf-exec.yml` (um contêiner `busybox` privilegiado que entra no host por `chroot` e roda
`leoflow job`, que só aceita subcomandos da lista branca). Receita, três chamadas à API da Hostinger:

```text
POST   /api/vps/v1/virtual-machines/2241651/docker
       {"project_name":"lf-doctor-1","content":"<texto de jobs/lf-exec.yml>","environment":"LF_CMD=doctor"}
GET    /api/vps/v1/virtual-machines/2241651/docker/lf-doctor-1/logs     (até aparecer "LF_JOB_DONE rc=0")
DELETE /api/vps/v1/virtual-machines/2241651/docker/lf-doctor-1/down     (sempre, depois de ler o resultado)
```

- `environment` é `CHAVE=valor`, uma por linha, até 8192 caracteres. `LF_CMD` é o comando do `leoflow` (`migrate preflight`, `smoke public`...).
  `LF_SET_<NOME>=valor` grava segredos antes de rodar (a seção 4.4 diz quais). O job apaga com `shred` o `.env` do projeto ao iniciar e
  remove os `LF_SET_*` do ambiente; mesmo assim apague o projeto Docker no fim, para o `environment` não ficar na Hostinger.
- A API devolve só as últimas 300 linhas. O log completo fica em `/opt/leoflow/logs/`; para ler mais, um job com `LF_CMD=log 250 restore`
  (últimas 250 linhas do log mais novo cujo nome começa com `restore`; `log list` lista os arquivos).
- Jobs longos (dump, restore, rclone) continuam rodando no servidor; faça poll do log a cada 1 a 2 minutos. Um por vez (`migrate` e `backup` usam trava).
- Risco aceito: o contêiner do job é privilegiado e vale o mesmo que a chave da API da Hostinger (que já pode recriar o VPS). A lista branca
  existe para evitar erro, não para conter um atacante que já tenha essa chave.

### 4.2 Canal SQL por HTTPS (`sqlgate`)

Substitui o `execute_sql` do MCP do Supabase, que não funciona contra o servidor novo.

- Contrato: `POST https://<host>/_lf/sql`, cabeçalho `X-LF-Admin-Token: <token>`, corpo `{"query":"select 1"}` (até 2 MB); a resposta é a do
  pg-meta (`/query`). Roda como role `postgres` (como no gerenciado). Para o que exige superusuário (`ALTER SYSTEM`, extensões), use job
  com `LF_CMD=sql` e `LF_SQL=...` (roda como `supabase_admin` no socket local).
- Autenticação forte e só HTTPS: token de 256 bits (`openssl rand -hex 32`), comparado pelo Caddy; sem token válido a resposta é 404 (não revela
  que o caminho existe); fail2ban (`leoflow-sqlgate`: 5 erros em 10 min = banimento de 2 h na cadeia `DOCKER-USER`); o Caddy já
  redireciona http para https, mas **nunca chame `http://`** (o cabeçalho iria em claro na primeira requisição). Opcional `SQLGATE_ALLOW_IPS`.
  Não existe porta 5432 pública, nem túnel.
- Ciclo de vida: desligado por padrão. `LF_CMD=sqlgate on 4` liga por 4 h (padrão 12 h, o `monitor` desliga ao expirar, atraso máximo de 5 min);
  `sqlgate off` apaga o token e o `SQLGATE_PASSWORD` do `secrets.env`. Abra só nas janelas em que a sessão precisa dele e feche ao final de cada uma.
- **Modo A (padrão, zero digitação):** a sessão gera o token, entrega por `LF_SET_SQLGATE_PASSWORD=<token>` junto de `LF_CMD=sqlgate on 4` e chama
  com `curl -H "X-LF-Admin-Token: ..."`. Custo: o token passa pela sessão e pelo `environment` do projeto Docker até o job começar.
- **Modo B (a sessão nunca vê o token):** o servidor gera o token e o manda ao Telegram do usuário (`LF_SQLGATE_NOTIFY=1` com o bot de alertas
  configurado); **[USUÁRIO]** cola o token no formulário do `request_credential` (host `srv2241651.hstgr.cloud`, cabeçalho `X-LF-Admin-Token`, sem prefixo);
  o proxy injeta o cabeçalho nas chamadas da sessão. Custo: uma colagem por ativação. Use se o proxy da sessão bloquear o host (o `request_credential`
  também libera o host) ou se a regra for "a sessão nunca guarda o token". **A CONFIRMAR** qual vale: da sessão,
  `curl -sS -o /dev/null -w '%{http_code}\n' https://srv2241651.hstgr.cloud/healthz` (200 = liberado; 403 do proxy = use o modo B).
- Riscos e como fechar: token vazado = SQL completo como `postgres` enquanto estiver ligado (mitigação: TTL curto, `sqlgate off` ao fim da janela,
  `SQLGATE_ALLOW_IPS` se o IP de saída da sessão for estável, fail2ban); força bruta inviável (256 bits + banimento); o log de acesso do Caddy guarda só método, URI e status
  (o corpo da consulta e o token não são gravados). Para encerrar de vez: `sqlgate off` e, se quiser remover o recurso, apagar a linha
  `import /etc/caddy/sqlgate.caddy` do Caddyfile e `leoflow stack restart caddy`.

### 4.3 O que substitui o MCP do Supabase

| Hoje (gerenciado) | Depois da virada |
|---|---|
| `execute_sql`, `apply_migration`, `list_tables` | sqlgate (4.2) ou job `LF_CMD=psql`/`sql`; migrations novas: `leoflow sql` com o arquivo, na ordem de `supabase/migrations` |
| `list_edge_functions`, `deploy_edge_function` | `leoflow functions status` / `sync repo` / `sync url` (seção 7, passo 6) |
| `get_logs`, advisors | `leoflow status`, `leoflow log`, logs do Docker via job `stack logs <serviço> 200` |
| `get_project_url`, chaves | `leoflow keys public` |

### 4.4 Quem fornece cada valor (mínimo de passos para você)

| Valor | Quem/como | Quando |
|---|---|---|
| JWT secret, chaves anon/service_role, chaves `sb_publishable_`/`sb_secret_`, senhas do Postgres, `SECRET_KEY_BASE`, chaves de criptografia | **gerados no servidor** pelo instalador (scripts oficiais `utils/generate-keys.sh` e `add-new-auth-keys.sh`); nunca saem de lá, exceto as públicas via `keys public` | Fase 1 |
| Senha da role `lf_migrator` (origem) | sessão gera, cria a role pelo MCP do Supabase (que o coordenador tem) e entrega ao servidor por `LF_SET_SRC_DB_PASSWORD` | Fase 0 |
| Chave S3 do Storage da origem (`SRC_S3_*`) | **A CONFIRMAR** como obter sem você: painel Storage > S3 Connection gera o par (ação sua, 1 min) ou o modo "session token" (ref + anon + service_role, pelo MCP). Alternativa sem S3: `migrate storage-rest` usa só a service_role | Fase 0 |
| Token do R2 (bucket de backup) | sessão cria bucket e token pela API da Cloudflare (MCP), entrega por job (`R2_*`) | Fase 0 |
| Segredos de terceiros (SMTP, Resend, Google, Telegram) | só você os tem (a Management API devolve apenas nome e digest): seção 12 separa o que é essencial do que pode esperar | Fase 3 e depois |
| Vault (13 segredos) | copiado **servidor a servidor** (`migrate vault`), valores nunca impressos; `*_url` reescritos e JWTs do projeto antigo trocados pelos novos | Fases 2 e 3 |
| Chave privada `age` dos backups | gerada no servidor; **[USUÁRIO]** guarda uma cópia no gerenciador de senhas (job `LF_CMD=age-key export`, uma linha) | antes de apagar a origem |

## 5. Linha do tempo e GO/NO-GO

Janela: sáb 05/12/2026 (fábrica parada). Durações estimadas; o ensaio mede e recalibra a virada.

| Fase | O que | Estimativa | GO para a próxima | NO-GO (o que fazer) |
|---|---|---|---|---|
| 0 | Preparação (seção 6) | 45 min | G0: role de leitura criada, `preflight` possível, bucket R2 criado, nada de merge pendente de migration | resolver o item; nada foi tocado na produção além da role |
| 1 | Construir o servidor (seção 7) | 45 a 75 min | G1: `status` com INSTALL_OK, `ports` OK, `smoke local` OK, certificado emitido (`smoke public`) | ler `LF_CMD=status` (mostra as últimas linhas do log do instalador); reaplicar `post-install.sh` (idempotente) ou `recreate` (nada de valor no disco ainda) |
| 2 | Ensaio com dados reais (seção 8) | 2 a 3 h | G2: critérios da seção 8.4 todos verdes | `migrate reset` e repetir; se 2 ensaios falharem pelo mesmo motivo, parar e rever o plano (domingo) |
| 3 | Virada (seção 9) | 3 a 5 h | G3: `verify --strict` igual, smoke público OK, login de teste OK | rollback nível 1 (seção 10), 5 min, zero perda |
| 4 | Observação (seção 11) | até seg 06:00 e 1 semana | G4: sem alertas, backup diário e `restore-test` OK, `ports` OK | rollback nível 2 enquanto o prazo permitir |

Prazos de decisão (BRT): **iniciar a virada até sáb 20:00** (G2 verde); depois disso só no domingo 08:00. **Rollback nível 2 só até dom 22:00**
(leva 30 a 45 min, deixa 8 h de folga até seg 06:00). Passou das 22:00 de domingo sem problema grave, o caminho é consertar para a frente.

## 6. Fase 0 - Preparação

1. **[SESSÃO] Congelar mudanças:** nenhum merge com migration até o fim da virada (uma migration nova depois do dump some do destino).
2. **[SESSÃO] Quem escreve direto na origem?** Estes serviços usam `DATABASE_URL`/pooler e **vão gravar na origem congelada se ninguém os mover**:
   `services/mes-api` (exige `*.pooler.supabase.com:6543` em `config.mjs`), `services/mes-dashboard` (`secrets.example.toml`), gateway WhatsApp, apontamentos
   de dispositivos (RFID/CLP). Descobrir onde rodam e quem os alimenta (**A CONFIRMAR**; consulta na origem: `select usename, application_name, client_addr, count(*)
   from pg_stat_activity group by 1,2,3 order by 4 desc`). Na virada, ou são desligados, ou apontados para o servidor novo (seção 13).
3. **[SESSÃO] Role de leitura na origem** (`sql/source-migrator-role.sql`, pelo `execute_sql` do MCP, que não tem variáveis do psql: troque `:'pw'` pelo literal entre aspas simples; a senha é aleatória, descartável e nunca vai a arquivo):
   `pg_read_all_data` + `pg_read_all_settings` + `BYPASSRLS` + `default_transaction_read_only=on`, mais `SELECT` em `vault.decrypted_secrets`.
   - **BYPASSRLS é essencial**: sem ele o `pg_dump` falha em tabela com RLS ou, pior, o `COPY` traz **linhas a menos sem erro**. O `migrate preflight`
     recusa seguir se sobrar tabela com RLS que a role não enxerga inteira (`sql/rls-guard.sql`).
   - **A CONFIRMAR** se o `postgres` do Supabase pode conceder: `select rolcreaterole, rolbypassrls from pg_roles where rolname='postgres'` (precisa `true`/`true`)
     e depois, como a role nova, `select rolbypassrls from pg_roles where rolname=current_user`.
   - **Alternativa B** (se o `alter role ... bypassrls` falhar): `grant postgres to lf_migrator` (e `supabase_auth_admin`, `supabase_storage_admin` se possível).
     Membro com herança conta como dono para o RLS (dono sem `FORCE ROW LEVEL SECURITY` ignora as políticas); o guard acusa se ainda sobrar tabela filtrada.
   - Se o `grant select on vault.decrypted_secrets` falhar: usar a conexão `postgres` (senha do banco) só no passo `migrate vault`, trocando `SRC_DB_USER`/`SRC_DB_PASSWORD` naquele job.
   - **Host e porta:** preferir o direto `db.uozuzdfvnufsjsonswag.supabase.co:5432` (usuário `lf_migrator`); ele é IPv6 e o VPS tem `2a02:4780:c6:888f::1`
     (**A CONFIRMAR** com job `LF_CMD=status` e, no servidor, `curl -6 -sS https://ifconfig.co`; se o IPv6 de saída não funcionar, use o pooler). Plano B: pooler em
     **modo sessão**, `aws-0-sa-east-1.pooler.supabase.com:5432` (host exato em Connect no painel, **A CONFIRMAR**), usuário `lf_migrator.uozuzdfvnufsjsonswag`.
     **Nunca 6543** (modo transação: o `pg_dump` não funciona). `sslmode=require` (criptografado, sem verificação da cadeia; risco residual baixo: role de leitura, temporária, senha aleatória).
   - Carga na origem Micro (2 vCPU compartilhados, 1 GB): use `MIG_JOBS=3` e deixe o dump rodar com a fábrica parada.
4. **[SESSÃO] R2:** criar bucket privado `leoflow-backups` e um token com escopo só nesse bucket (a chave secreta do R2 é o SHA-256 do valor do token).
5. **[SESSÃO] Referência para rollback:** anotar as URLs e chaves públicas atuais que o frontend usa e o `Gilsantosz/ac-prod` na versão de hoje (o rollback é "reverter o PR").
6. **[SESSÃO] Inventário da origem** (depois da Fase 1, com o servidor de pé): `LF_CMD=migrate inventory`; o relatório lista schemas, extensões, roles, cron, Vault
   (só nomes), funções com `supabase.co`, e **Vault/cron com JWT do projeto antigo** (que a cópia troca pelas chaves novas).
7. **[SESSÃO] Diferenças repositório x produção:** `list_edge_functions` (33) contra `ls supabase/functions` (25 pastas mais `_shared`): as que existem só na produção precisam
   ser baixadas e entrar por `leoflow functions sync url`. Anotar também `verify_jwt` de cada uma (a lista `LF_PUBLIC_FUNCTIONS` do instalador vem de
   `infra/hostinger/.env.example`; **A CONFIRMAR** com `GET /v1/projects/{ref}/functions`).
8. **A CONFIRMAR configuração do Auth e do Storage da origem** (Management API `GET /v1/projects/{ref}/config/auth`, `.../config/storage`): `disable_signup`, expiração do JWT,
   limites de taxa, SMTP, URLs de redirecionamento (`LF_SITE_URL`, `LF_ADDITIONAL_REDIRECT_URLS`), provedores externos (Google?) e limite global de tamanho de arquivo
   (`FILE_SIZE_LIMIT`). O instalador usa `LF_DISABLE_SIGNUP=false` por paridade; ajuste `GOTRUE_*` conforme o que a API devolver.

**G0:** itens 3 e 4 prontos, item 2 respondido, nenhum merge de migration pendente.

## 7. Fase 1 - Construir o servidor

Tudo daqui é **[SESSÃO]** e não toca na produção.

1. `bash infra/hostinger/build-post-install.sh --check` (confirma que o `post-install.sh` está em dia e abaixo de 48 KB; hoje ~40 KB). A configuração não secreta
   está no topo, em texto puro: `LF_API_DOMAIN` (padrão `srv2241651.hstgr.cloud`), `LF_ACME_EMAIL`, `LF_SITE_URL`, `LF_ALLOWED_ORIGINS`, `LF_PUBLIC_FUNCTIONS`... Ajuste com `sed` no
   texto do cabeçalho antes de enviar, sem mexer na carga.
2. `POST /api/vps/v1/post-install-scripts` `{"name":"leoflow-2026-12-05","content":"<arquivo>"}` e anote o `id`.
3. `GET /api/vps/v1/virtual-machines/2241651` e `GET /api/vps/v1/templates`: usar o `template_id` Ubuntu 24.04 (de preferência o mesmo que a máquina tem hoje; **A CONFIRMAR**
   que o Docker Manager da Hostinger funciona com o Docker CE que o instalador põe; se existir a imagem "Ubuntu 24.04 com Docker", prefira-a, o instalador detecta o Docker).
4. `POST /api/vps/v1/virtual-machines/2241651/recreate` `{"template_id":..., "post_install_script_id":..., "password":"<gerada, 24 caracteres>"}` (apaga o disco; não há nada de valor ainda;
   o firewall continua associado). A senha de root não é mais usada: o SSH fica `PermitRootLogin prohibit-password`. Opcional `ssh_keys` se você quiser acesso humano de emergência.
5. Esperar a ação (`GET .../actions`) e o fim da instalação (10 a 25 min: apt, Docker, imagens). Como não há SSH: tentar `GET .../docker` e, assim que responder, rodar
   o job `LF_CMD=status` (mostra "instalação" concluída ou as últimas linhas do log do instalador). Falhou no meio: o `post-install.sh` salvo em `/opt/leoflow/post-install.sh` é idempotente;
   um job `LF_CMD=kit apply` + `stack up` retoma a pilha, ou novo `recreate`.
6. Conferir com jobs: `LF_CMD=doctor`, `LF_CMD=ports` (só 22/80/443), `LF_CMD=smoke local`, `LF_CMD=keys public` (URL + chaves **públicas** para o PR do frontend).
7. DNS: `getent hosts srv2241651.hstgr.cloud` precisa devolver `189.12.103.2` (**A CONFIRMAR**, `dig +short srv2241651.hstgr.cloud`). Se não devolver, `LF_CMD=domain set 189-12-103-2.sslip.io`
   funciona na hora (Let's Encrypt valida pela porta 80, aberta no firewall). `api.leoflow.net` é opcional e pode vir **antes** da virada (registro A para `189.12.103.2`, sem proxy da Cloudflare
   para a emissão do certificado) com `domain set api.leoflow.net,srv2241651.hstgr.cloud`; o primeiro host da lista é o oficial e entra no `iss` do JWT, nas URLs do Vault e nas funções:
   decida o oficial **antes** de os usuários entrarem (trocar depois = PR + `domain set` + `migrate rewrite-urls` + novo login).
8. **Edge Functions:** `LF_CMD=functions keygen` imprime a chave pública de deploy; **[USUÁRIO ou MCP do GitHub]** cadastra em Settings > Deploy keys (somente leitura) do repositório;
   `LF_CMD=functions sync repo main` copia `supabase/functions/*` para `volumes/functions/` (o roteador oficial `main/` é preservado). Alternativa sem chave: `functions sync url <url> <sha256>`.
   O conteúdo do `volumes/functions/main/index.ts` recebe o patch de `PUBLIC_FUNCTIONS` (verify_jwt=false só nas listadas; as demais exigem JWT).
9. Opcional e recomendado: snapshot da Hostinger do servidor limpo (`POST .../snapshot`), para voltar a "construído e vazio" sem refazer a Fase 1.

**G1:** `status` com instalação concluída; `ports` sem exposição; `smoke local` sem FALHA; `smoke public` com certificado válido; `functions status` lista as funções.

## 8. Fase 2 - Ensaio com dados reais

A origem fica **viva e intocada** (só leitura pela `lf_migrator`). Cron do destino fica **desligado** para não duplicar envios.

### 8.1 Credenciais e conferências

Job `lf-orig-1` com `LF_SET_SRC_PROJECT_REF`, `LF_SET_SRC_DB_HOST`, `LF_SET_SRC_DB_PORT`, `LF_SET_SRC_DB_USER`, `LF_SET_SRC_DB_PASSWORD`, `LF_SET_SRC_S3_ENDPOINT`
(`https://uozuzdfvnufsjsonswag.storage.supabase.co/storage/v1/s3`), `LF_SET_SRC_S3_ACCESS_KEY_ID`, `LF_SET_SRC_S3_SECRET_ACCESS_KEY`, `LF_SET_SRC_S3_REGION=sa-east-1`
(e `LF_SET_R2_*` se for ligar backup agora). Depois `LF_CMD=migrate preflight` (versão major igual, RLS ok, extensões disponíveis, disco livre ≥ 60 GB).

### 8.2 Sequência

| # | Job (`LF_CMD`) | O que faz | Observação |
|---|---|---|---|
| 1 | `migrate prepare` | roles próprios (inclui **`mes_api` e `mes_leitura`**, com senha nova em `/etc/leoflow/role-passwords.env`), ajustes por role (ex.: `statement_timeout`), extensões com o mesmo schema | as senhas novas vão para quem usa a role (seção 13) |
| 2 | `migrate dump` | `pg_dump -Fd -j` de `public`, `private`, `supabase_migrations` e demais schemas do app | ~15 a 30 min |
| 3 | `migrate copy-managed` | `auth.users`, `auth.identities`, `storage.buckets`, `storage.objects` por `COPY` com **ids preservados** (interseção de colunas) | `20261019021000_scoped_pcp_reset.sql` junta por `storage.objects.id` |
| 4 | `migrate restore` | `pg_restore -j` com `--role=postgres` e `session_replication_role=replica`, WAL arquivado desligado durante a carga | 30 a 60 min; ler `log 120 restore` |
| 5 | `migrate post` | gatilhos/políticas em `auth`/`storage`/`realtime`, publicações do Realtime, `app.*` do banco, filas **pgmq**, **cron copiado inativo**, reescrita de URL (`cron.job` e funções) | |
| 6 | `migrate vault` | copia os segredos do Vault servidor a servidor; `*_url` trocam a URL antiga pela nova; JWT do projeto antigo vira a chave nova | nomes e tamanhos apenas no log |
| 7 | `migrate storage` | `rclone copy` S3 para S3 com `-I` (necessário: os metadados já existem no destino e, sem `-I`, o rclone pularia todos os arquivos) | 25 a 60 min; alternativa `storage-rest` |
| 8 | `migrate analyze` e `migrate verify` | `ANALYZE`; contagem + impressão digital por tabela, estrutura, arquivos do Storage, cron | origem viva: diferenças em tabelas tocadas por cron são esperadas |
| 9 | `backup base` e `backup daily` | começa a cadeia de PITR (o WAL foi desligado durante a carga) e testa o envio ao R2 | só com R2 configurado |

`LF_CMD=migrate all` encadeia 1 a 8 (com `MIG_JOBS=3` no `environment` para a origem Micro).

### 8.3 Verificações extras

- `migrate scan-urls`: procura a URL antiga **dentro dos dados** do dump. URLs gravadas em colunas (imagens, desenhos) não são reescritas sozinhas; decidir tabela a tabela e aplicar
  `update ... set col = replace(col, 'https://uozuzdfvnufsjsonswag.supabase.co', 'https://<host>')` (pelo sqlgate, com revisão). **A CONFIRMAR** o que aparece.
- Funções com regex de validação `[a-z0-9]+\.supabase\.co` (migration `20261116141249_whatsapp_report_schedules.sql:297`): `migrate post` já relaxa; conferir a saída "AINDA aponta para supabase.co" (deve vir vazia).
- Segredos das Edge Functions: o essencial (seção 12) com `LF_SET_FN_*`, depois `LF_CMD=functions restart`.
- `LF_CMD=smoke public` com `SMOKE_TEMP_USER=1`: cria usuário descartável pela API admin, faz login, chama o PostgREST com o token e apaga o usuário (**só no ensaio**: gatilhos do app podem rodar).
- Teste de chamada real: uma função com `verify_jwt` (401 sem token) e uma pública; o WebSocket do Realtime responde 101 (já no smoke).

### 8.4 G2 (critérios de GO do ensaio)

1. `preflight` sem erro; `restore` só com erros de objetos já existentes (schema `public`, extensões); `post` sem "AINDA aponta para supabase.co".
2. `verify`: todas as tabelas iguais (ou diferença explicada por escrita ao vivo), `estrutura igual`, `arquivos do Storage = objetos`, `cron.job` igual.
3. `smoke local` e `smoke public` sem FALHA, incluindo login do usuário descartável e `ports` ok.
4. `migrate vault`: 13 segredos no destino e nenhum `*_url` com `supabase.co`.
5. Tempos medidos de dump, restore e storage anotados (definem a duração da virada).
6. `backup daily` enviado ao R2 (é condição para abrir na Fase 3; o `restore-test` entra em G4).

NO-GO: `migrate reset` (exige `CONFIRM_RESET=YES_ERASE_NEW_SERVER` no `environment`; apaga só o servidor novo) e repetir depois de corrigir.

## 9. Fase 3 - Virada

Pré-condições: G2 verde; **[USUÁRIO]** confirma por escrito o início (derruba o app por algumas horas); os serviços da seção 6 item 2 identificados.

| # | Passo | Quem | Reversível |
|---|---|---|---|
| 1 | Aviso de manutenção no frontend (opcional, sem mudar de endereço) | sessão | sim |
| 2 | **Congelar a origem** com `sql/source-freeze.sql` pelo MCP: anota e desliga os jobs ativos do pg_cron, sessões novas nascem somente leitura (`default_transaction_read_only`) e derruba sessões do app. **Anote a lista de `jobs_ativos`** | sessão | sim, rollback nível 1 (seção 10) |
| 3 | `LF_CMD=migrate freeze-check`: prova que a origem parou de receber escrita (duas amostras com 30 s) e que não há job ativo | sessão | n/a |
| 4 | Desligar/mover os serviços que escrevem direto (mes-api, mes-dashboard, gateway) | sessão/usuário | sim |
| 5 | `migrate reset` (com `CONFIRM_RESET`), depois `migrate all` com `MIG_JOBS=3` (refaz tudo com a origem congelada) | sessão | sim (o servidor novo é descartável até a abertura) |
| 6 | `migrate verify --strict`: **tudo exato**, senão NO-GO e rollback nível 1 | sessão | n/a |
| 7 | Segredos de terceiros essenciais e adiáveis conforme a seção 12; `functions restart` | usuário/sessão | sim |
| 8 | `backup base` + `backup daily` para o R2; `LF_CMD=age-key export` e **[USUÁRIO]** guarda a linha no gerenciador de senhas | sessão/usuário | n/a |
| 9 | `LF_CMD=smoke public` (sem `SMOKE_TEMP_USER`); teste real: **[USUÁRIO]** entra com a própria conta num **preview** do frontend apontado ao servidor novo (a URL do preview precisa estar em `LF_ADDITIONAL_REDIRECT_URLS`) e faz uma leitura | sessão/usuário | n/a |
| 10 | `LF_CMD=migrate delta baseline` e **abertura**: merge do PR do coordenador (URL e chave pública novas no frontend e no Worker; seção 13) e deploy | coordenador | sim, rollback nível 2 |
| 11 | `LF_CMD=migrate cron-enable`: liga no destino **só** os jobs que estavam ativos na origem e grava `CUTOVER_DONE` (a partir daí `reset` é recusado) | sessão | desligando de novo |
| 12 | Mover mes-api/mes-dashboard/gateway para o servidor novo (senhas de `role-passwords.env`) | sessão/usuário | sim |
| 13 | `smoke public` de novo, `doctor`, e observar `monitor` por 30 min | sessão | n/a |

Ordem de segurança: o passo 11 (cron) vem depois da abertura e do smoke, nunca antes; assim nenhum e-mail/Telegram/WhatsApp duplicado sai de dois lugares ao mesmo tempo.
Os jobs do cron da origem **permanecem desligados** (passo 2) até um rollback.

**G3:** `verify --strict` igual; smoke público sem FALHA; login real do usuário; `ports` ok; backup no R2.

## 10. Rollback (garantido até seg 07/12 06:00 BRT)

| Nível | Quando | O que fazer | Perda | Tempo |
|---|---|---|---|---|
| 0 | antes do congelamento (Fases 0 a 2) | nada: a origem nunca foi tocada. Basta apagar a role `lf_migrator` (`sql/source-migrator-drop.sql`) | nenhuma | 1 min |
| 1 | congelou, mas o frontend ainda não foi apontado ao novo | `sql/source-unfreeze.sql` com `-v jobs='<lista anotada no passo 2>'`: volta o banco para leitura e escrita e religa os jobs; reabrir os serviços do passo 4 | nenhuma | ~5 min |
| 2 | frontend/Worker já apontam para o novo | (1) reverter o PR e fazer deploy (frontend e Worker voltam ao gerenciado; ~10 a 15 min de CI); (2) `source-unfreeze.sql`; (3) conferir que o cron da origem voltou; (4) no novo, `LF_CMD=migrate delta` lista as tabelas escritas desde a abertura: se vazio, descartar; se houver escrita real, **decisão humana**: exportar essas linhas (`pg_dump --data-only -t ...` do novo) e aplicá-las na origem tabela a tabela | só o que foi escrito no novo depois da abertura (a fábrica está parada, deve ser pouco) | 30 a 45 min |
| 3 | depois de seg 06:00 | continua possível enquanto a origem estiver intacta (7+ dias), mas a reconciliação cresce com o uso | depende | horas |

Importante: o `source-unfreeze.sql` começa com `SET default_transaction_read_only = off` (depois do congelamento toda sessão nova nasce somente leitura; sem isso o `ALTER` falha; testado em PG16).
O servidor novo **não é desligado** no rollback: vira ambiente de ensaio (`migrate reset`). Não rotacione nem apague nada da origem durante 7 dias.

## 11. Fase 4 - Observação e consolidação

- **Primeiras 30 min e a cada hora até dormir:** `status`, `doctor`, `smoke public`, `migrate delta` (volume de escrita), alertas do Telegram (monitor a cada 5 min: disco, memória, contêineres, Postgres, conexões, archiver, backup, HTTPS, sqlgate, spool de WAL).
- **Dom 06/12:** acompanhar o primeiro `backup storage` (02:30) e `backup daily` (03:10), o `base` físico (dom 04:30) e o WAL no R2; conferir `leoflow backup list`.
- **Seg 07/12 06:00 (limite do rollback garantido):** G4 ou decisão de manter o rollback aberto.
- **Em 1 semana sem incidente (≥ 12/12):** `sqlgate off`, `source-migrator-drop.sql` (**só então**), apagar projetos `lf-*` antigos, revisar o Vault, trocar chaves expostas em chats, e só depois considerar pausar o gerenciado (**A CONFIRMAR** no painel as condições de pausa e de restauração do projeto gerenciado antes de decidir).

## 12. Segredos de terceiros: essenciais x adiáveis

**Essenciais para abrir** (todos gerados no servidor, nada para você fornecer): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, JWT.
As Edge Functions recebem `SUPABASE_*` automaticamente do compose.

**Adiáveis** (seus; a função que usa fica degradada até você entregar; nenhuma impede login, leitura ou apontamento):

| Segredo | Funções (`Deno.env.get` em `supabase/functions`) | O que não funciona sem ele | Como obter |
|---|---|---|---|
| `SMTP_USER`, `SMTP_PASS`, `REPORT_FROM_EMAIL` | recover-password, send-report-email, send-scheduled-reports | e-mail de recuperação de senha e relatórios por e-mail | cofre do dono / painel do provedor SMTP |
| `RESEND_API_KEY`, `AUTH_EMAIL_FROM` | os mesmos (`AUTH_EMAIL_FROM` só em recover-password) | idem (se o envio for por Resend) | painel da Resend (a chave pode ser recriada) |
| `GOOGLE_OAUTH_CLIENT_ID`/`SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`, `GOOGLE_DRIVE_BACKUP_FOLDER_ID` | _shared/driveRetention, archive-production-history, drive-oauth-callback, drive-production-retention, sync-google-drive-archive | arquivamento no Google Drive. **Mudou o callback**: `DRIVE_CALLBACK` (`oauth.ts`) e o URI de redirecionamento no Google Cloud Console precisam apontar para `https://<host>/functions/v1/drive-oauth-callback`; o refresh token provavelmente precisa ser reautorizado | Google Cloud Console + nova autorização |
| `TELEGRAM_BOT_TOKEN`, `leoflow_telegram_*` (Vault) | _shared, telegram-report-webhook, telegram-reports | relatórios no Telegram. O Vault já vem na cópia; o **webhook do Telegram** precisa ser re-registrado para a URL nova (`setWebhook`) | @BotFather |
| `ALLOWED_ORIGINS` | _shared (CORS das funções) | sem ele só valem os padrões; o instalador já grava `LF_ALLOWED_ORIGINS` | já definido |

Entrega: `LF_SET_FN_<NOME>=valor` no `environment` de um job (nomes `FN_*` vão para `functions.env`) e `LF_CMD=functions restart`. O alerta de infraestrutura usa um bot **separado** (`TELEGRAM_BOT_TOKEN`
em `secrets.env`, não em `functions.env`). Os valores no `environment` do Docker Manager ficam salvos na conta da Hostinger até o job iniciar: apague o projeto logo após o uso.

## 13. O que muda de endereço (PR do coordenador)

Valores novos: `leoflow keys public` devolve a URL base e as chaves **públicas** (`sb_publishable_...` e a anon legada). Prefira a chave `sb_publishable_...` (aceita por
`worker/copilot-core.mjs:60`, que exige `ref` na anon legada).

| Onde | O que fazer |
|---|---|
| GitHub Actions: `deploy.yml` (`EXPECTED_PROJECT_ID`, checagem de host nas linhas ~219-221, segredos `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`) | trocar a URL e a chave; a checagem de host hoje exige `<ref>.supabase.co` e falharia |
| ~11 workflows de CI com a URL fixa (`telegram-reports-ci`, `mes-alerts-dashboard-ci`, `sector-isolation`, `activity-report-mobile-ci`, `copilot-ci`, `people-capacity-ci`, `piece-drawing-ci`, `admin-batch-completion-ci`, `copilot-connectivity-ci`, `mobile-consultation-manual-reports-ci`, `pcp-v3-ci`) | decidir se continuam testando a produção antiga ou a nova |
| `src/lib/runtimeEnvironment.js` (`PRODUCTION_PROJECT_REF`; o "ref" vem do primeiro rótulo do host, vira `srv2241651`) e `src/lib/whatsappReports.js:50` | atualizar a constante; a chave de armazenamento da sessão muda de nome, então **todos entram de novo** (esperado) |
| `src/lib/supabaseClient.js:133` | compara o `iss` do token com `https://<ref>.supabase.co/`; no novo é `https://<host>/auth/v1` |
| `index.html` (CSP `connect-src` e `preconnect`) | acrescentar `https://<host>` e `wss://<host>`; manter o antigo até o fim do prazo de rollback |
| `worker/copilot.mjs:8`, `copilot-agent.mjs:12`, `copilot-pieces.mjs:4` (constante `DATABASE`) e `copilot-core.mjs:60` | URL nova; a checagem `claims.ref` |
| Worker `ac-prod2` (`wrangler.jsonc`) e segredos do Worker | **A CONFIRMAR** (`wrangler secret list`) se guardam `SUPABASE_URL`/chaves |
| `services/whatsapp-gateway/src/reports.ts:5`, `scheduled-reports.ts:5` (+README) | URL base e callback das funções |
| `supabase/functions/_shared/driveRetention/oauth.ts:2` | `DRIVE_CALLBACK` (e URI no Google Cloud Console) |
| `services/mes-api/config.mjs` | hoje só aceita `*.pooler.supabase.com:6543`; no novo é necessário aceitar o endereço do Supavisor/Postgres do servidor novo (decisão: rodar o serviço no mesmo VPS, via rede do Docker, ou túnel). **A CONFIRMAR** onde ele roda hoje |
| `services/mes-dashboard/secrets.example.toml`, `base44/functions/syncSupabaseProduction/entry.ts`, `edge-worker/.env.example`, `.env.example` | URLs/chaves |
| Migrations futuras | `20260901025000_collection_runtime_health_v9_2_2.sql:367` embute a URL antiga; se reaplicada, rodar `LF_CMD=migrate rewrite-urls` |

Roles `mes_api` e `mes_leitura`: existem (como `NOLOGIN`) nas migrations; `migrate prepare` recria as que a origem tem com login, com **senha nova**
(`/etc/leoflow/role-passwords.env`, root 0600; entregue ao serviço por um job sem imprimir no log) e copia `ALTER ROLE ... SET` (timeouts); as permissões vêm no `pg_restore`.

## 14. Backups e restauração

| O que | Quando | Onde | Retenção |
|---|---|---|---|
| `pg_dump -Fc` completo + pacote de segredos (`.env` da pilha, `functions.env`, `pgsodium_root.key`, globais com hashes de senha) criptografado com **age** | diário 03:10 | R2 `daily/` | 14 dias; o dia 1 de cada mês também em `monthly/` (~6 meses) |
| `pg_basebackup` | domingo 04:30 | R2 `base/` | 4 semanas |
| WAL (`archive_command` grava `.gz` no spool; `wal-ship` envia a cada minuto) | contínuo | R2 `wal/` | 35 dias |
| Arquivos do Storage (`rclone sync`) | diário 02:30 | R2 `storage/` | espelho |
| `restore-test` (restaura o último dump em banco descartável e compara contagens) | dia 2 do mês 05:00 | no servidor | alerta no Telegram |

Recuperação de desastre: o que **está** coberto é a integridade (o `restore-test` mensal restaura o último dump num banco descartável e compara contagens) e a existência dos insumos
(dump, base física, WAL, Storage e pacote de segredos no R2). O que **não** foi ensaiado nesta entrega é o caminho completo "servidor perdido -> servidor novo com os dados", e ele ainda não tem
subcomando próprio (os jobs só executam a lista branca do `leoflow`): hoje exigiria um `restore` implementado e ensaiado (pendência P1). Plano: `recreate` com o mesmo `post-install.sh`; recolocar a chave privada
`age` (a cópia que você guardou) para abrir `daily/<ts>/secrets.tar.age`, que traz o `.env` da pilha **e a `pgsodium_root.key`** (sem ela o Vault não abre); `pg_restore` do `db.dump`; `rclone sync` de `storage/`; para ponto no tempo,
base física + WAL com `restore_command = 'gunzip -c /caminho/%f.gz > %p'` e `recovery_target_time` ([doc oficial](https://www.postgresql.org/docs/17/continuous-archiving.html)).
Enquanto a origem gerenciada existir, ela é o plano B; ensaiar a recuperação antes de apagá-la.

## 15. Segurança e riscos residuais

| Risco | Tratamento | Resíduo |
|---|---|---|
| Chave da API da Hostinger = root no VPS (job privilegiado, recreate) | lista branca de comandos, jobs apagados, nunca no repositório | aceito (é a única via de operação) |
| `post-install.sh` legível na conta da Hostinger | sem segredos; só configuração pública | nenhum |
| Segredos no `environment` do Docker Manager | `shred` ao iniciar, remoção dos `LF_SET_*`, apagar o projeto | janela entre criar o projeto e o job iniciar |
| Dump da origem via `sslmode=require` | role temporária de leitura, senha aleatória, derrubada ao final | sem verificação da cadeia (MITM teórico) |
| Docker publica portas por cima do ufw | só o Caddy publica 80/443; Supavisor e gateway em `127.0.0.1`; `leoflow ports` e teste do compose | monitorar `ports` a cada mudança |
| sqlgate | seção 4.2 | token vazado dentro da janela |
| Perda do disco | backups no R2 + snapshot opcional; WAL contínuo | até 1 min de WAL |
| JWT novo invalida sessões | esperado: todos entram de novo | nenhum |

## 16. A CONFIRMAR (consolidado, com o comando que confirma)

1. `postgres` concede `BYPASSRLS` e `select` no Vault: `select rolcreaterole, rolbypassrls from pg_roles where rolname='postgres'`; depois, como `lf_migrator`, `select rolbypassrls from pg_roles where rolname=current_user` e `select count(*) from vault.decrypted_secrets`.
2. IPv6 de saída do VPS: job `LF_CMD=status` e `curl -6 -sS https://ifconfig.co` no servidor; senão pooler modo sessão 5432.
3. DNS `srv2241651.hstgr.cloud` -> `189.12.103.2`: `dig +short srv2241651.hstgr.cloud`; DNS de `leoflow.net` (Cloudflare?) para `api.leoflow.net`.
4. `template_id` do Ubuntu 24.04 e Docker Manager com Docker CE: `GET /api/vps/v1/templates` e um job `LF_CMD=doctor`.
5. Onde o script de post-install é gravado/logado (`/post_install`, `/post_install.log`): `ls -l /post_install*` via job; se não existir, o `post-install.sh` usa `$0`.
6. Proxy da sessão libera `srv2241651.hstgr.cloud`: `curl -sS -o /dev/null -w '%{http_code}' https://srv2241651.hstgr.cloud/healthz`.
7. Lista `verify_jwt=false` real e as ~8 funções que só existem na produção (33 menos 25) (`list_edge_functions` x `ls supabase/functions`).
8. Config do Auth/Storage da origem (`disable_signup`, JWT expiry, SMTP, provedores, `FILE_SIZE_LIMIT`): `GET /v1/projects/{ref}/config/auth` e `/config/storage`.
9. Chave S3 do Storage da origem (painel Storage > S3 Connection) ou modo session token; se falhar, `migrate storage-rest`.
10. Quem escreve direto na origem (mes-api, mes-dashboard, gateway) e onde rodam: `pg_stat_activity` (seção 6, item 2).
11. Segredos do Worker `ac-prod2`: `wrangler secret list`.
12. URLs gravadas em colunas de dados: `migrate scan-urls`.
13. URLs das docs oficiais marcadas na seção 2 e o caminho completo de recuperação de desastre (seção 14, pendência P1: não ensaiado).
14. Tempos reais de dump/restore/storage: medidos no ensaio (recalibram as estimativas).

## 17. O que você precisa fazer (mínimo)

1. Autorizar o início da virada e estar disponível para um login de teste (seção 9, passos 1 e 9).
2. Quando a sessão pedir pelo `request_credential`: colar o valor no formulário (só se o modo B do sqlgate for necessário e para os segredos de terceiros da seção 12).
3. Guardar uma linha da chave `age` no gerenciador de senhas (30 s).
4. Cadastrar a chave de deploy no GitHub (Settings > Deploy keys, somente leitura), se a sessão não tiver como fazer pelo MCP do GitHub.
5. Decidir o domínio oficial (`srv2241651.hstgr.cloud` agora ou `api.leoflow.net` se o DNS puder apontar antes) e, se usar Google Drive/Telegram, reautorizar depois da virada.

## Apêndice A. Comandos `leoflow` (uso em jobs: `LF_CMD=<comando>`)

`stack render|up|down|restart|ps|logs|pull|wait` | `kit apply|update` | `psql` `sql` | `ports` `doctor` `status` | `log [linhas] [prefixo]` | `secrets set` | `sqlgate on [h]|off|status` |
`domain set <host>[,<host2>]` | `keys public` | `age-key export` | `backup daily|base|storage|prune|restore-test|list` | `migrate preflight|inventory|prepare|dump|copy-managed|restore|post|vault|storage|storage-rest|analyze|verify [--strict]|all|freeze-check|cron-enable|delta [baseline]|reset|scan-urls|rewrite-urls` |
`functions keygen|sync repo|sync url|status|restart` | `smoke [local|public]`.

## Apêndice B. Arquivos do kit (`infra/hostinger/`)

`post-install.sh` (gerado; bootstrap legível + carga) | `installer.sh` (fonte do instalador) | `build-post-install.sh` (gerador e teste de tamanho) | `VERSIONS` (versões e sha256 fixados) |
`compose/` (override do Compose, Caddyfile, `pg_hba.conf`) | `bin/` (`leoflow`, `leoflow-migrate`, `-backup`, `-wal-ship`, `-monitor`, `-functions`, `-smoke`, `lib.sh`) |
`sql/` (inventário, guarda de RLS, objetos gerenciados, role de migração, congelar/descongelar) | `jobs/lf-exec.yml` (modelo do job) | `.env.example` (todas as variáveis e de onde vêm) |
`tests/run-tests.sh` (sintaxe, shellcheck, YAML, merge do compose, portas, segredos, carga) e `tests/migrate-native-test.sh` (teste funcional com dois clusters PG16).
