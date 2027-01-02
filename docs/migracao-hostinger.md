# Migração do Supabase gerenciado para o Supabase self-hosted na Hostinger

Roteiro operacional da migração do projeto `uozuzdfvnufsjsonswag` (Supabase gerenciado, sa-east-1) para o VPS Hostinger KVM 4
(ID 2241651, Campinas, IPv4 `189.12.103.2`, IPv6 `2a02:4780:c6:888f::1`). Branch `claude/migracao-hostinger`; o kit está em `infra/hostinger/`.
Revisado em 05/12/2026 (revisão sênior: correções nos commits a6466cea..HEAD do branch; decisões nas seções 4.4, 6, 8 e 13).

Legenda: **[SESSÃO]** = a sessão de nuvem que opera o servidor executa; **[USUÁRIO]** = só você pode fazer;
**A CONFIRMAR** = não foi possível verificar daqui; vem sempre com o comando que confirma.
Estimativas de duração são palpites até o ensaio medir de verdade.

## 1. Regras de ouro

1. A origem (projeto gerenciado) só sofre mudanças reversíveis: a role temporária `lf_migrator` (somente leitura), a política temporária de
   leitura do Storage (só durante a cópia, com token), o congelamento da virada e os jobs do pg_cron desativados. Nada de pausar, apagar,
   rebaixar plano ou rotacionar chave da origem durante pelo menos uma semana depois da virada.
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
| Origem | PG 17.6, 6,9 GB, 13 usuários, 53.472 objetos / 2,9 GB no Storage, 22 jobs pg_cron, 13 segredos no Vault, 298 tabelas com RLS, **21 Edge Functions publicadas** (todas no repositório; as pastas `ai-analyze-production`, `export-report-file`, `generate-report` e `pcp-import-engine` NÃO estão publicadas e não são instaladas) | coordenador (05/12) |
| Papel `postgres` da origem | `rolcreaterole` e `bypassrls`, ADMIN em `pg_read_all_data`, `SELECT` em `vault.decrypted_secrets` | coordenador (05/12) |
| Destino | KVM 4: 4 vCPU, 16 GB, 200 GB NVMe; recriado com o template **1121 "Ubuntu 24.04 with Docker"**; firewall Hostinger em 22/80/443 | coordenador |
| Self-hosted | pasta `docker/` do `supabase/supabase` na tag `self-hosted/v0.8.6` (commit fixado em `VERSIONS`); Postgres `supabase/postgres:17.6.1.136` (mesma major da origem, exigência do `pg_restore`) | `infra/hostinger/VERSIONS` |
| Operação | sem SSH para a sessão: API da Hostinger (post-install, recreate, Docker Manager com `content` e `environment` de até 8192 caracteres e 300 linhas de log) | coordenador |
| Rede da sessão | o proxy da sessão **libera** `srv2241651.hstgr.cloud` (sqlgate modo A e `smoke public` funcionam). Nenhum outro host é necessário no plano principal; `189-12-103-2.sslip.io` só se o DNS do nome oficial falhar (seção 7, passo 7) | coordenador (05/12) |
| Repositório | público: o bootstrap (id 8600, ~2 KB) baixa o `post-install.sh` do commit fixado e confere o sha256; o kit viaja dentro dele (tar.xz em base64, ~50 KB desde 05/12, acima dos 48 KB da Hostinger: só pelo bootstrap) | `build-post-install.sh` |
| Quem mais escreve no banco | ninguém conectado como `mes_api`/`mes_leitura` hoje; `whatsapp-gateway` é um Worker da Cloudflare; `mes-api`/`mes-dashboard`: hospedagem desconhecida (render.com?) | coordenador |
| Config do Auth da origem | não legível daqui: o kit assume `DISABLE_SIGNUP=true` (o app não chama `signUp`; usuários pela função `admin-users`) | revisão |

Referências oficiais: [Self-Hosting com Docker](https://supabase.com/docs/guides/self-hosting/docker),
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
                       hosts: srv2241651.hstgr.cloud (oficial) + 189-12-103-2.sslip.io (plano B de DNS, LF_SSLIP_FALLBACK=1)
gateway --> auth(GoTrue) | rest(PostgREST) | realtime | storage (arquivos em volumes/storage) | edge-runtime (functions)
db: supabase/postgres 17.6 (sem porta publicada) <- supavisor 127.0.0.1 | WAL arquivado em /opt/leoflow/wal-spool (pausável)
cron do host: wal-ship (1 min) | monitor (5 min) | backup diário 03:10, base física dom 04:30, storage 02:30, restore-test dia 2
Cloudflare R2 (opcional no fim de semana; configurar em até 1 semana): daily/ base/ monthly/ wal/<system_id>/ storage/
```

## 4. Como a sessão opera um servidor sem SSH

### 4.1 Jobs `lf-*` (único jeito de executar comandos no host)

O modelo está em `infra/hostinger/jobs/lf-exec.yml` (um contêiner `busybox` privilegiado que entra no host por `chroot` e roda
`leoflow job`, que só aceita subcomandos da lista branca). O kit **não depende** do Docker Manager para funcionar (cron, backups e a pilha rodam
sozinhos), mas a sessão depende dele para operar; por isso o template 1121 (Docker do próprio template, que o Docker Manager enxerga).
Receita, três chamadas à API da Hostinger:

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
- Jobs longos (`migrate all`, dump, restore, storage) continuam rodando enquanto o projeto existir: **não apague o projeto antes do `LF_JOB_DONE`**.
  Faça poll do log a cada 1 a 2 minutos. Um por vez (`migrate` e `backup` usam trava). Nome de projeto novo a cada job (`lf-<cmd>-<n>`).
- Risco aceito: o contêiner do job é privilegiado e vale o mesmo que a chave da API da Hostinger (que já pode recriar o VPS). A lista branca
  existe para evitar erro, não para conter um atacante que já tenha essa chave.
- **Firewall da API (WAF).** A API da Hostinger passa o corpo de cada pedido por um firewall de assinaturas de ataque com pontuação:
  vários trechos "suspeitos" no mesmo pedido somam pontos e ele volta `403 Forbidden` sem chegar à Hostinger. Levantamento de 06/12
  (95 pedidos de job): os 7 bloqueados eram scripts colados no `content` que juntavam `file://`, `curl` para o **próprio servidor**
  (`https://srv2241651...`) com `Origin`/`Authorization`/`-w '%{http_code}'`, host interno com porta (`api-gw:8000`), `vault.` e
  modelos `{{ }}`; dos 88 que passaram, 18 baixavam do GitHub (`raw.githubusercontent.com`). O GitHub nunca foi a causa.
  Regra: **nada de script no `content`**. Use sempre o `lf-exec.yml` fixo e só o `LF_CMD` no `environment`; conferências pela
  internet (HTTP do próprio servidor) são feitas a partir da sessão, não de dentro do job.

### 4.2 Canal SQL por HTTPS (`sqlgate`)

Substitui o `execute_sql` do MCP do Supabase, que não funciona contra o servidor novo.

- Contrato: `POST https://srv2241651.hstgr.cloud/_lf/sql`, cabeçalho `X-LF-Admin-Token: <token>`, `Content-Type: application/json`, corpo `{"query":"select 1"}`
  (até 2 MB); a resposta é a do pg-meta (`/query`). Roda como role `postgres` (como no gerenciado). Para o que exige superusuário (`ALTER SYSTEM`,
  extensões), use job com `LF_CMD=sql` e `LF_SQL=...` (roda como `supabase_admin` no socket local).
- Autenticação forte e só HTTPS: token de 256 bits (`openssl rand -hex 32`), comparado pelo Caddy; sem token válido a resposta é 404 (não revela
  que o caminho existe); fail2ban (`leoflow-sqlgate`: 5 erros em 10 min = banimento de 2 h na cadeia `DOCKER-USER`; `LF_CMD=unban` desbane); **nunca
  chame `http://`** (o cabeçalho iria em claro na primeira requisição). `SQLGATE_ALLOW_IPS` existe, mas **não use** com a sessão: o IP de saída do proxy
  não é garantidamente estável e um bloqueio no meio da virada custa mais que o ganho (o token de 256 bits é o controle).
- Ciclo de vida: desligado por padrão. `LF_CMD=sqlgate on 4` liga por 4 h (padrão 4 h, máximo 12; o `monitor` desliga ao expirar, atraso máximo de 5 min);
  `sqlgate off` apaga o token. Abra só nas janelas em que a sessão precisa dele e feche ao final de cada uma.
- **Modo A (o que vale hoje):** a sessão gera o token, entrega por `LF_SET_SQLGATE_PASSWORD=<token>` junto de `LF_CMD=sqlgate on 4` e chama
  com `curl -H "X-LF-Admin-Token: ..."`. Custo: o token passa pela sessão e pelo `environment` do projeto Docker até o job começar.
- Modo B (reserva): o servidor manda o token ao Telegram do usuário (`LF_SQLGATE_NOTIFY=1`) e o usuário cola no `request_credential`.
- Log: o Caddy grava cabeçalhos da requisição no log JSON; o filtro do `Caddyfile` **apaga** `X-Lf-Admin-Token`, `Apikey`, `Authorization`, `Cookie` e
  `Set-Cookie` antes de gravar (testado no caddy 2.11.9). O corpo da consulta não é gravado.
- Riscos: token vazado = SQL completo como `postgres` enquanto estiver ligado (mitigação: TTL curto, `sqlgate off` ao fim da janela, fail2ban).
  O pg-meta como `postgres` é aceitável: é o mesmo poder que o `execute_sql` do MCP já tem hoje na origem.

### 4.3 O que substitui o MCP do Supabase

| Hoje (gerenciado) | Depois da virada |
|---|---|
| `execute_sql`, `apply_migration`, `list_tables` | sqlgate (4.2) ou job `LF_CMD=psql`/`sql`; migrations novas: `leoflow sql` com o arquivo, na ordem de `supabase/migrations` |
| `list_edge_functions`, `deploy_edge_function` | `leoflow functions status` / `sync db <sha256>` (seção 7, passo 8) |
| `get_logs`, advisors | `leoflow status`, `leoflow log`, logs do Docker via job `stack logs <serviço> 200` |
| `get_project_url`, chaves | `leoflow keys public` |

### 4.4 Quem fornece cada valor (mínimo de passos para você)

| Valor | Quem/como | Quando |
|---|---|---|
| JWT secret, chaves anon/service_role, `sb_publishable_`/`sb_secret_`, senhas do Postgres, `SECRET_KEY_BASE`, chaves de criptografia | **gerados no servidor** pelo instalador (`utils/generate-keys.sh` e `add-new-auth-keys.sh` oficiais); nunca saem de lá, exceto as públicas via `keys public` | Fase 1 |
| Senha da role `lf_migrator` (origem) | sessão gera (`openssl rand -hex 24`), cria a role pelo MCP e entrega por `LF_SET_SRC_DB_PASSWORD` | Fase 2 |
| Leitura do Storage da origem | **opção (c), sem ação sua**: a sessão abre uma política temporária só leitura com token (`sql/source-storage-read-open.sql`) e entrega `LF_SET_SRC_STORAGE_TOKEN` + `LF_SET_SRC_ANON_KEY` (chave **pública** da origem, `get_publishable_keys`) | Fases 2 e 3 |
| Token do R2 | **adiado**: opcional no fim de semana (o MCP da Cloudflare não cria token de R2). Configurar em até 1 semana (seção 14) | depois |
| Segredos de terceiros (SMTP, Resend, Google, Telegram) | só você os tem: seção 12 separa o essencial do adiável | Fase 3 e depois |
| Vault (13 segredos) | copiado **servidor a servidor** (`migrate vault`), valores nunca impressos; `*_url` reescritos, JWTs do projeto antigo trocados pelos novos | Fases 2 e 3 |
| Chave privada `age` dos backups | gerada no servidor; **[USUÁRIO]** guarda uma cópia no gerenciador de senhas (job `LF_CMD=age-key export`, uma linha) | Fase 3 |

### 4.5 Edge Functions: o servidor busca no GitHub

O repositório é público: o servidor lê o GitHub por HTTPS, sem chave nem segredo (`leoflow functions`; a chave de deploy SSH só
seria necessária se o repositório ficasse privado: `functions keygen` e cadastro em Settings > Deploy keys).

- **Automático:** `/etc/cron.d/leoflow-functions` roda `leoflow functions auto` a cada 10 min. Se o `main` mudou e a pasta
  `supabase/functions` mudou junto, publica (clone raso só dessa pasta, pula as 4 não publicadas, preserva `main/`, recria o
  edge-runtime e confere que ele ficou de pé), mas **só fora do turno**: horas de `LF_FUNCTIONS_AUTO_HOURS` (Brasília; padrão
  22 h às 5 h). Fora delas registra "aguardando" uma vez em `/opt/leoflow/logs/functions-auto.log` e espera. Commit sem mudança
  nas funções não reinicia nada.
- **Na hora (fim de semana parado, almoço):** job com `LF_CMD=functions sync repo main`.
- **Migrações continuam manuais**, mas o `auto` avisa (log e Telegram, quando houver token) das migrações do `main` que ainda não
  estão em `supabase_migrations.schema_migrations`. As que já faltavam no registro na 1ª conferência ficam em
  `/etc/leoflow/migrations.baseline` e não viram aviso.
- `LF_CMD=functions status`: commit publicado, o que espera a janela e se o automático está ligado. `functions schedule off` desliga.

### 4.6 Conexões da API (PostgREST): pool quente

No Postgres, catálogo e planos ficam guardados **por conexão**: a primeira execução de cada função numa conexão nova custa de
0,1 a 0,45 s a mais. O PostgREST troca cada conexão do pool a cada 30 min (`db-pool-max-lifetime`, padrão 1800 s) e distribui os
pedidos em rodízio; uma função chamada poucas vezes por hora quase sempre caía numa conexão que ainda não a tinha executado.

- **Medição (21/12/2026, produção parada, canal sqlgate):** lista de lotes da consulta 313 ms fria x 8 ms quente; busca de pedido
  por `id` 458 ms x 43 ms; indicadores da Reposição 335 ms x 53 ms. As médias do `pg_stat_statements` (263, 236 e 1.002 ms) eram
  próximas do tempo **frio**. Uma conexão quente ocupa ~27 MB; o servidor usa de 4,4 a 6,4 GB dos 16 GB.
- **Ajuste 1 (21/12, manhã):** `PGRST_DB_POOL_MAX_LIFETIME=43200` (12 h) no `compose/docker-compose.leoflow.yml`.
- **O ajuste 1 sozinho não bastou.** Conferência de 21/12 à noite: as conexões passavam dos 30 min (a vida de 12 h pegou), mas o
  banco continuou abrindo o mesmo número de sessões por hora e as médias do dia não caíram. A amostragem das conexões a cada 30 s
  mostrou o motivo: com 4 conexões o pool ficava estável; quando uma rajada o levava a 7 ou mais, o rodízio deixava cada conexão
  parada mais de 30 s entre dois usos (a sonda do gateway usa uma a cada 5 s) e o `db-pool-max-idletime` (padrão 30 s) fechava a
  conexão da vez. Resultado: uma conexão nova a cada 5 s, todas frias, enquanto o pool não encolhesse. No horário de trabalho,
  cada tela aberta dispara pedidos em paralelo, então isso acontecia o dia todo.
- **Ensaio (PostgREST 14.18 e Postgres locais, sonda a cada 5 s e uma rajada de 9 pedidos):** com ocioso de 30 s, 21 conexões
  novas em 2 min depois da rajada; com ocioso de 12 h, nenhuma (as 9 ficaram abertas e quentes).
- **Ajuste 2 (22/12):** `PGRST_DB_POOL_MAX_IDLETIME=43200` (12 h), junto com a vida de 12 h. O pool cresce até o pico de pedidos
  simultâneos e fica; o teto é `PGRST_DB_POOL` (30 conexões, ~0,8 GB no pior caso; o banco aceita 200 conexões).
- **Aplicar ou mudar:** `kit update <url> <sha256>` e depois `stack up` (recria só o contêiner `rest`; a API fica cerca de 4 s
  fora, faça fora do turno). Para outro valor sem mexer no kit: job com `LF_SET_STK_PGRST_DB_POOL_MAX_LIFETIME=<segundos>` ou
  `LF_SET_STK_PGRST_DB_POOL_MAX_IDLETIME=<segundos>` e `LF_CMD=stack up`. Para voltar aos padrões: `1800` e `30`.
- **Conferir:** amostrar `select pid, now()-backend_start from pg_stat_activity where application_name like 'PostgREST%'` por alguns
  minutos, com uso real ou depois de uma rajada: os mesmos `pid` continuam e nenhum novo aparece a cada 5 s.

Observado e **não** alterado: o gateway (Envoy, arquivo do Supabase oficial `volumes/api/envoy/cds.yaml`) testa a saúde do `rest`
com `GET /` a cada 5 s, e o PostgREST monta o OpenAPI do esquema inteiro a cada teste (215 mil vezes em 12 dias, cerca de 18% do
tempo de execução do banco). O limite desse teste é 2 s; três falhas seguidas tiram a API do ar para o gateway.

### 4.7 Registro das chamadas lentas (diagnóstico, desde 23/12/2026)

- **Por quê:** a medição de 22/12 mostrou que a média das consultas é puxada por poucas chamadas de vários segundos
  (lista de lotes: 6,4 s na primeira chamada depois de horas sem uso, 0,4 s na primeira de cada conexão, 13 ms repetida),
  mas os contadores do `pg_stat_statements` são acumulados e não dizem **quando** o tempo foi gasto.
- **O que é:** a migração `20261223020000_perf_statement_samples_v1.sql` cria `private.perf_statement_samples_v1` e a tarefa
  `leoflow-perf-samples-v1` (pg_cron, a cada 5 minutos), que grava os contadores acumulados das consultas acompanhadas
  (chamadas, tempo total, blocos lidos do disco, tempo de leitura) e quatro marcadores: `_sessoes`, `_disco`,
  `_copia_seguranca` (os `COPY ... TO stdout` do backup) e `_pecas_gravadas`. Só lê estatísticas; guarda 14 dias;
  nenhum perfil do aplicativo lê a tabela.
- **Como ler:** a diferença entre duas fotos seguidas dá a janela de 5 minutos. Média = Δ`total_ms` / Δ`calls`;
  parte gasta lendo disco = Δ`read_ms` / Δ`total_ms`. Janela lenta com leitura de disco alta e logo depois de um salto em
  `_copia_seguranca` aponta para dado fora da memória; janela lenta sem leitura de disco e depois de um salto em
  `_pecas_gravadas` aponta para recálculo.
- **Como tirar:** `supabase/rollbacks/20261223020000_perf_statement_samples_v1.sql`. É diagnóstico: tirar quando a causa
  estiver identificada.

### 4.8 Manter em uso as páginas que as telas leem (desde 24/12/2026)

- **Por quê:** a leitura do registro da seção 4.7 em 23/12 mostrou que as chamadas de vários segundos são sempre o primeiro
  uso depois de 40 minutos ou mais sem uso. Páginas que já estão em `shared_buffers`, sem nenhuma leitura de disco, levam de
  20 a 70 vezes mais na primeira leitura depois de um período paradas (registro de auditoria, 208 MB: 2.229 ms contra 31 ms).
  O `free -m` do servidor mostra a memória compartilhada igual antes e depois (4.199 MB), ou seja, não é o swap do servidor:
  o atraso vem de baixo, da memória da máquina virtual. Uma tabela relida a cada 5 minutos não esfria.
- **O que é:** a migração `20261224030000_keep_pages_in_use_v1.sql` instala a extensão `pgstattuple`, cria o procedimento
  `private.keep_pages_in_use_v1(teto_total_mb, teto_por_relação_mb, usos_mínimos, segundos_máximos)` e a tarefa `leoflow-keep-pages-in-use-v1`
  (pg_cron, minutos 2, 7, 12...). A cada rodada ele relê as tabelas e os índices btree mais usados de `public` e `private`
  (pelas estatísticas de uso do banco), até 1.500 MB no total e 160 MB por relação. Só leitura; cada relação na sua própria
  transação, com trava de leitura comum, pulada se não conseguir a trava em 1 s. Blocos que não estão em `shared_buffers`
  são lidos por um anel próprio e não expulsam nada de lá.
- **Como acompanhar:** `private.keep_in_use_runs_v1` guarda 14 dias de rodadas (relações, páginas, duração, relação mais
  lenta). Rodada normal leva cerca de 1 s; rodada de vários segundos indica que algo esfriou (depois de reinício do banco,
  por exemplo). O efeito nas telas aparece no registro da seção 4.7: as janelas lentas de primeiro uso devem sumir.
- **Limite:** é um paliativo. Não cobre tabelas maiores que 160 MB (os registros que só crescem) nem a memória dos outros
  serviços da pilha. A correção de verdade é memória garantida para a máquina virtual, que depende da hospedagem.
- **Como tirar:** `supabase/rollbacks/20261224030000_keep_pages_in_use_v1.sql` (a extensão fica instalada).

## 5. Linha do tempo e GO/NO-GO

Janela: sáb 05/12 e dom 06/12/2026 (fábrica parada); a fábrica volta seg 07/12 06:00. Horários BRT; durações estimadas, o ensaio recalibra.

| Fase | O que | Meta (sáb) | GO para a próxima | NO-GO (o que fazer) |
|---|---|---|---|---|
| 1 | Construir o servidor (seção 7) | 08:00 a 10:00 | G1: `status` com instalação concluída, `ports` OK, `smoke local` e `smoke public` OK, 21 funções | `status` mostra o log do instalador; reaplicar (idempotente) ou `recreate` (nada de valor no disco) |
| 2 | Ensaio com dados reais (seção 8) | 10:00 a 14:30 | G2: critérios da seção 8.4 | `migrate reset` e repetir; 2 falhas pelo mesmo motivo = parar e replanejar para domingo |
| 3 | Virada (seção 9) | **início entre 15:00 e 18:00** (limite duro 20:00), 3 a 5 h | G3: `verify --strict` igual, smoke público OK, login real OK | rollback nível 1 (seção 10), 5 min, zero perda |
| 4 | Observação (seção 11) | até seg 05:00 | G4: sem alertas, backup diário local OK, `ports` OK | rollback nível 2 enquanto o prazo permitir |

Prazos de decisão: **iniciar a virada até sáb 20:00** (G2 verde); se escorregar, plano B **dom 08:00** (mesma sequência). **Rollback nível 2 só até dom 22:00**
(30 a 45 min, deixa 8 h de folga até seg 06:00). Passou das 22:00 de domingo sem problema grave: consertar para a frente.
Começar a virada perto das 20:00 empurra a abertura para ~01:00 de domingo, com o time cansado; por isso a meta é 15:00 a 18:00.

## 6. Fase 0 - Preparação (sem tocar na produção)

1. **[SESSÃO] Congelar mudanças:** nenhum merge com migration até o fim da virada (uma migration nova depois do dump some do destino).
2. **[SESSÃO] Quem escreve direto na origem:** ninguém conectado como `mes_api`/`mes_leitura` (coordenador). Mesmo assim, na virada o congelamento
   derruba qualquer sessão desses papéis. `mes-api`/`mes-dashboard` (hospedagem desconhecida) e o Worker `whatsapp-gateway`: itens a apontar
   depois (seção 13), **não bloqueiam** a virada.
3. **[SESSÃO] Gerar e guardar só na sessão:** senha da `lf_migrator` (`openssl rand -hex 24`), token do Storage (`openssl rand -hex 32`), token do
   sqlgate (`openssl rand -hex 32`), senha de root do recreate (24 caracteres com maiúscula, minúscula, número e um de `-().&@?'#;/,+`).
4. **[SESSÃO]** `bash infra/hostinger/tests/run-tests.sh` verde e `bash infra/hostinger/build-post-install.sh --check`.

**G0:** itens 1, 3 e 4.

## 7. Fase 1 - Construir o servidor

Tudo daqui é **[SESSÃO]** e não toca na produção.

1. Configuração não secreta no topo do `post-install.sh`, em texto puro: `LF_API_DOMAIN=srv2241651.hstgr.cloud`, `LF_DISABLE_SIGNUP=true`,
   `LF_SSLIP_FALLBACK=1`, `LF_PUBLIC_FUNCTIONS` (as 10 de produção), `LF_SITE_URL`, `LF_ALLOWED_ORIGINS`... Não mexa na carga.
2. `POST /api/vps/v1/post-install-scripts` `{"name":"leoflow-2026-12-05-bootstrap","content":"<bootstrap-post-install.sh>"}` -> anote o `id`.
   Feito assim em 05/12 (id 8600): o repositório é público, então o `bootstrap-post-install.sh` (1,2 KB, texto puro) baixa o
   `post-install.sh` do commit fixado em `REV`, confere o `SUM` (sha256) e só então o executa como `/post_install`. Evita colar 48 KB de
   base64 numa chamada de API (um caractere errado quebraria a carga). Ao mudar o kit: novo commit enviado, novo `REV` e `SUM`, novo script.
   **Cuidado (05/12):** a Hostinger roda o post-install como filho do `qemu-guest-agent`; o `apt upgrade` do instalador atualiza esse
   pacote e o reinício do serviço mata o instalador (o log para em "Setting up qemu-guest-agent"). O bootstrap agora roda o kit com
   `systemd-run --unit=leoflow-install`; para reexecutar num servidor já recriado, job com `chroot /host systemd-run ... /bin/bash -c
   'dpkg --configure -a; exec /bin/bash /post_install'` (projeto `lf-rerun-1` de 05/12). A alternativa sem GitHub tem o mesmo problema.
   Alternativa sem GitHub: deixou de existir em 05/12 (com o `acl-sync` o `post-install.sh` passou de 48 KB; o build avisa).
3. `POST /api/vps/v1/virtual-machines/2241651/recreate` `{"template_id":1121,"post_install_script_id":<id>,"password":"<senha do passo 0.3>"}`.
   Apaga o disco (não há nada de valor); o firewall continua associado. Opcional `ssh_keys` para acesso humano: com chave autorizada o instalador
   passa a `PermitRootLogin prohibit-password` e desliga senha; **sem chave**, mantém o padrão da imagem (senha forte + fail2ban), para não trancar
   ninguém fora. O acesso de último recurso é o console/recuperação da Hostinger, que não depende do sshd.
4. `GET /api/vps/v1/virtual-machines/2241651/actions` até a ação `recreate` terminar; depois `GET .../docker` até responder e o job `LF_CMD=status`
   (10 a 25 min: apt, imagens). Parar se: 40 min sem `INSTALL_OK`: ler `status` (últimas linhas do log); reaplicar com job `LF_CMD=kit apply` + `stack up`
   ou novo `recreate`.
5. Jobs `LF_CMD=doctor`, `LF_CMD=ports` (só 22/80/443 fora de loopback), `LF_CMD=smoke local`. Parar se: qualquer FALHA.
6. Da sessão: `curl -sS -o /dev/null -w '%{http_code}\n' https://srv2241651.hstgr.cloud/healthz` = `200` com certificado válido, e job `LF_CMD=smoke public`.
7. **DNS:** se o passo 6 der timeout/erro de certificado, o nome ainda aponta para o IP antigo. Opções, nesta ordem:
   (a) esperar a Hostinger atualizar (até ~30 min); (b) **[USUÁRIO]** cria `api.leoflow.net` A `189.12.103.2` (nuvem **cinza** na Cloudflare) e
   `LF_CMD=domain set api.leoflow.net,srv2241651.hstgr.cloud`; (c) só para o ensaio: o servidor já atende `189-12-103-2.sslip.io`
   (exige liberar esse host no proxy da sessão). Não use sslip.io como host oficial da produção. O 1º host da lista é o oficial (vai para o `iss`
   do JWT, URLs do Vault e funções): **decida antes da virada** (trocar depois = PR + `domain set` + `migrate rewrite-urls` + novo login).
8. **Edge Functions (sem chave de deploy, sem host novo):**
   - Na sessão: `tar -czf fn.tgz -C supabase functions` e `sha256sum fn.tgz`; `base64 -w0 fn.tgz` (~420 KB).
   - Job `LF_SET_SQLGATE_PASSWORD=<token>` + `LF_CMD=sqlgate on 4`.
   - sqlgate: `create schema lf_admin; create table lf_admin.blob(name text, seq int, b64 text, primary key(name, seq)); revoke all on schema lf_admin from public, anon, authenticated, service_role;`
     e `insert into lf_admin.blob values ('functions', 1, '<base64>')` (partes de até ~1,5 MB se crescer; `seq` 1, 2, ...).
   - Job `LF_CMD=functions sync db <sha256>`: confere o sha256, instala, **pula as 4 pastas não publicadas**, reinicia o edge-runtime e apaga o schema `lf_admin`.
   - Parar se: sha256 não confere, ou `LF_CMD=functions status` não listar as 21 com as 10 públicas marcadas.
9. Recomendado: `POST /api/vps/v1/virtual-machines/2241651/snapshot` (servidor limpo; `snapshot/restore` volta aqui sem refazer a Fase 1).

**G1:** instalação concluída; `ports` sem exposição; `smoke local` e `smoke public` sem FALHA (inclui CORS de `https://leoflow.net` e
`whatsapp-report-schedules` pública); `functions status` com 21 funções.

## 8. Fase 2 - Ensaio com dados reais

A origem fica **viva** (só leitura pela `lf_migrator` e pela política temporária). Cron do destino fica **desligado**.

### 8.1 Credenciais e conferências

1. MCP na origem (`execute_sql`): `sql/source-migrator-role.sql` com a senha literal no lugar de `:'pw'`. Conferir: `select rolbypassrls from pg_roles where rolname='lf_migrator'` = `true`.
2. MCP `get_publishable_keys` na origem: anote a `sb_publishable_...` (pública). Se o `storage-probe` recusar a publishable, use a anon legada.
3. MCP na origem: `sql/source-storage-read-open.sql` com o token do passo 0.3 no lugar de `__TOKEN__` (o SQL começa com `set default_transaction_read_only = off`).
   Conferência no fim do próprio arquivo: 2 linhas (`objects` e `buckets`).
4. Job `lf-orig-1` com `LF_SET_SRC_PROJECT_REF=uozuzdfvnufsjsonswag`, `LF_SET_SRC_DB_HOST=db.uozuzdfvnufsjsonswag.supabase.co`, `LF_SET_SRC_DB_PORT=5432`,
   `LF_SET_SRC_DB_USER=lf_migrator`, `LF_SET_SRC_DB_PASSWORD=...`, `LF_SET_SRC_STORAGE_TOKEN=...`, `LF_SET_SRC_ANON_KEY=sb_publishable_...` e
   `LF_CMD=migrate preflight`. O preflight tenta o host direto (IPv6) e, se não houver IPv6 de saída, cai sozinho para os poolers `aws-0`/`aws-1-sa-east-1`
   em modo sessão (usuário `lf_migrator.uozuzdfvnufsjsonswag`) e grava a rota que funcionou. Também confere DNS+TLS do host oficial, versões das
   extensões (morre se a versão da origem de `pgmq`, `supabase_vault` ou `pg_cron` não existir no destino; a imagem fixada tem pgmq 1.5.1, vault 0.2.8 a 0.3.1 e pg_cron até 1.6.4, conferido), RLS legível inteira, disco, objetos acima do limite de 50 MB e fatores MFA.
   Parar se: qualquer ERRO; avisos de MFA ou de objeto grande pedem decisão (MFA não é copiado; objeto grande exige `LF_SET_STK_STORAGE_FILE_SIZE_LIMIT` + `stack up`).
5. Job `LF_CMD=migrate storage-probe` (precisa do passo 8.2 #3 antes, porque usa uma linha de `storage.objects` do destino; o `migrate all` cobre isso).

### 8.2 Sequência (`LF_CMD=migrate all` com `MIG_JOBS=3` no `environment` encadeia 1 a 8)

| # | Comando | O que faz | Observação |
|---|---|---|---|
| 1 | `migrate prepare` | roles próprios (inclui `mes_api` e `mes_leitura`, senha nova em `/etc/leoflow/role-passwords.env`), ajustes por role, extensões no mesmo schema | |
| 2 | `migrate dump` | `pg_dump -Fd -j` dos schemas do app | ~15 a 30 min |
| 3 | `migrate copy-managed` | `auth.users`, `auth.identities`, `storage.buckets`, `storage.objects` por `COPY` com ids preservados (interseção de colunas) | |
| 4 | `migrate restore` | `pg_restore -j` com `--role=postgres`; arquivamento de WAL **pausado** (`/wal-spool/PAUSED`) durante a carga | 30 a 60 min |
| 5 | `migrate post` | RLS/funções/gatilhos do app e políticas em `auth`/`storage`/`realtime` (funções voltam a ser do `postgres`; gatilhos da plataforma não são recriados), publicações, filas pgmq, **cron copiado inativo**, reescrita de URL em `cron.job` e funções | saída "AINDA aponta para supabase.co" deve vir vazia |
| 6 | `migrate vault` | Vault servidor a servidor; `*_url` com a URL nova; JWT do projeto antigo vira chave nova; ignora `lf_mig_*` | só nomes/tamanhos no log |
| 7 | `migrate storage-rest` | REST da origem (anon + token) -> REST local com `x-upsert` (mesmo id, tipo e cache), confere tamanho, retomável; limites de bucket suspensos durante a cópia e recopiados da origem; depois `storage-meta` (dono, datas) | 53 mil objetos: estimativa 20 a 40 min com `MIG_TRANSFERS=12`; falhou algo: rodar de novo, só o que falta |
| 8 | `migrate analyze` e `migrate verify` | `ANALYZE`; contagem + impressão digital por tabela (inclui `owner` do Storage), estrutura, arquivos = objetos, cron | origem viva: diferença em tabela tocada por cron é esperada |

Depois do ensaio: MCP na origem `sql/source-storage-read-close.sql` (conferência = 0 linhas). Na virada a política é aberta de novo com **outro** token.

**Plano B do Storage** (só se o `storage-probe` falhar com a política aberta, ex.: a versão gerenciada do storage-api não expõe o cabeçalho ao RLS):
**[USUÁRIO]** gera a chave em Storage > S3 Connection no painel da origem e grava o par no Vault da origem (painel, Vault) com os nomes
`lf_mig_s3_access_key_id` e `lf_mig_s3_secret_access_key` (~2 min; a sessão nunca vê a chave). Job `MIG_STORAGE=s3` + `LF_CMD=migrate storage`:
o servidor lê o par pela `lf_migrator` e copia com `rclone` (S3 -> S3 local, `-I`, limites de bucket suspensos, `storage-meta` no fim). Depois: MCP
`delete from vault.secrets where name like 'lf\_mig\_%'` e revogar a chave no painel.

### 8.3 Verificações extras

- `migrate scan-urls`: URL antiga **dentro dos dados**. Colunas com URL (imagens, desenhos) não são reescritas sozinhas; decidir tabela a tabela
  (`update ... set col = replace(col, 'https://uozuzdfvnufsjsonswag.supabase.co', 'https://<host>')`, pelo sqlgate, com revisão).
- `20261116141249_whatsapp_report_schedules.sql:297` valida a URL do cron com a regex `^https://[a-z0-9]+\.supabase\.co/...`: o `post` reescreve para o
  host novo **exato** (antes da revisão virava `[a-z0-9.-]+`, aceitando qualquer domínio). Conferir: nenhuma linha "AINDA aponta".
- Segredos das Edge Functions: o essencial (seção 12) com `LF_SET_FN_*`, depois `LF_CMD=functions restart`.
- `LF_CMD=smoke public` com `SMOKE_TEMP_USER=1`: cria usuário descartável pela API admin, faz login, chama o PostgREST e apaga o usuário (**só no ensaio**).

### 8.4 G2 (critérios de GO do ensaio)

1. `preflight` sem erro; `restore` só com erros de objetos já existentes (schema `public`, extensões); `post` sem "AINDA aponta para supabase.co".
2. `verify`: tabelas iguais (ou diferença explicada por escrita ao vivo), estrutura igual, arquivos do Storage = objetos, `cron.job` igual,
   "permissões (ACL) iguais" (o `acl-sync` roda no `all`; sem ele o restore deixa anon com acesso a tudo no `public`). Desde 05/12
   o `acl-sync` também iguala os grants por COLUNA (`grant select (a, b) on t`): o `revoke all on table` do passo de tabelas apaga
   esses grants, e na virada `authenticated` perdeu a leitura de `pcp_order_load_assignments` (lotes apareceram sem carga vinculada).
3. `storage-rest`: "53472 de 53472 copiados; falhas: 0" (ou a contagem real do `inventory`).
4. `smoke local` e `smoke public` sem FALHA, incluindo login do usuário descartável e `ports` ok.
5. `migrate vault`: 13 segredos no destino e nenhum `*_url` com `supabase.co`.
6. Tempos de dump, restore e storage anotados (a soma + 1 h é a duração da virada).
7. `backup daily` local concluído (`LF_CMD=backup daily`; sem R2 ele fica em `/opt/leoflow/backups`). R2 **não** é condição de GO neste fim de semana.

NO-GO: `migrate reset` (exige `CONFIRM_RESET=YES_ERASE_NEW_SERVER`; apaga só o servidor novo) e repetir depois de corrigir.

## 9. Fase 3 - Virada

Pré-condições: G2 verde; **[USUÁRIO]** confirma por escrito o início; política do Storage do ensaio já fechada.

| # | Passo | Parar se | Reversível |
|---|---|---|---|
| 1 | Aviso de manutenção no frontend (opcional) | | sim |
| 2 | MCP na origem: `sql/source-freeze.sql`. **Anote `jobs_ativos`** (entrada do cron-enable e do unfreeze) | a lista não veio ou o `do` falhou | nível 1 |
| 3 | Job `LF_CMD=migrate freeze-check` | "AINDA recebe escrita" (descobrir quem e derrubar) | n/a |
| 4 | MCP na origem: `sql/source-storage-read-open.sql` com um token **novo**; job `LF_SET_SRC_STORAGE_TOKEN=<novo>` + `LF_CMD=migrate storage-probe` (usa as linhas do ensaio ainda no destino: prova, ANTES do reset, que a origem congelada serve a leitura) | conferência ≠ 2 linhas; probe sem `200` com credencial | sim (close) |
| 5 | Job `migrate reset` (`CONFIRM_RESET=YES_ERASE_NEW_SERVER`), depois `LF_CMD=migrate all` com `MIG_JOBS=3` | qualquer ERRO; `storage-rest` com falhas após 2 rodadas | sim (servidor novo é descartável até a abertura) |
| 6 | `LF_CMD=migrate verify --strict` | qualquer diferença: NO-GO e rollback nível 1 | n/a |
| 7 | MCP na origem: `sql/source-storage-read-close.sql` | conferência ≠ 0 linhas | n/a |
| 8 | Segredos essenciais (seção 12); `functions restart` | | sim |
| 9 | `LF_CMD=backup daily` (local) e `LF_CMD=age-key export`: **[USUÁRIO]** guarda a linha no gerenciador de senhas | backup falhou | n/a |
| 10 | `LF_CMD=smoke public`; **[USUÁRIO]** entra com a própria conta num preview do frontend apontado ao servidor novo (URL do preview em `LF_ADDITIONAL_REDIRECT_URLS`) | login ou leitura falhou | n/a |
| 11 | `LF_CMD=migrate delta baseline` e **abertura**: merge do PR do coordenador (seção 13) e deploy | CI vermelho | nível 2 |
| 12 | `LF_CMD=migrate cron-enable <jobs_ativos do passo 2>`: liga no destino só esses jobs e grava `CUTOVER_DONE` (`reset` passa a ser recusado) | "jobs inexistentes no destino" | desligando de novo |
| 13 | `smoke public`, `doctor`, observar `monitor` por 30 min; `sqlgate off` | `doctor` mostra falhas do cron e erros do pg_net dos últimos 15 min e testa o pg_net na URL pública e no gateway interno: os dois têm de responder (virada de 05/12: filas pgmq ausentes e `/etc/hosts` com o domínio em 127.0.1.1; corrigidos por `migrate pgmq` e `hosts-fix`) | n/a |

Ordem de segurança: cron só depois da abertura e do smoke (nada de e-mail/Telegram/WhatsApp duplicado). Os jobs da origem **ficam desligados**
até um rollback.

**G3:** `verify --strict` igual; smoke público sem FALHA; login real do usuário; `ports` ok; backup local feito; chave `age` guardada.

## 10. Rollback (garantido até seg 07/12 06:00 BRT)

| Nível | Quando | O que fazer | Perda | Tempo |
|---|---|---|---|---|
| 0 | antes do congelamento | fechar a política do Storage (`source-storage-read-close.sql`) e apagar a `lf_migrator` (`source-migrator-drop.sql`) | nenhuma | 1 min |
| 1 | congelou, frontend ainda no gerenciado | `sql/source-storage-read-close.sql`; `sql/source-unfreeze.sql` com a lista anotada (pelo MCP não há variável do psql: troque `:'jobs'` por `'1,2,3'`) | nenhuma | ~5 min |
| 2 | frontend/Worker já apontam para o novo | (1) reverter o PR e deploy (~10 a 15 min de CI); (2) `source-unfreeze.sql`; (3) conferir o cron da origem; (4) no novo, `LF_CMD=migrate delta` lista as tabelas escritas desde a abertura: vazio = descartar; escrita real = **decisão humana** (exportar linhas do novo e aplicar na origem tabela a tabela); (5) no novo, desligar o cron (`select cron.alter_job(jobid, active := false) from cron.job where active` pelo sqlgate) | só o escrito no novo depois da abertura (fábrica parada: pouco) | 30 a 45 min |
| 3 | depois de seg 06:00 | possível enquanto a origem estiver intacta (7+ dias), reconciliação cresce com o uso | depende | horas |

O servidor novo não é apagado no rollback. Depois do `cron-enable` o `reset` é recusado (marcador `CUTOVER_DONE`): para reusar o servidor como ensaio,
`snapshot/restore` do passo 7.9 ou novo `recreate`.

## 11. Fase 4 - Observação e consolidação

- **Primeiras 30 min e a cada hora até dormir:** `status`, `doctor`, `smoke public`, `migrate delta`, alertas (monitor a cada 5 min).
- **Dom 06/12:** primeiro `backup daily` (03:10) e `base` (04:30) locais; `leoflow backup list`.
- **Seg 07/12 05:00:** G4 ou decisão de manter o rollback aberto.
- **Em até 1 semana (≥ 12/12):** R2 (bucket privado + token de escopo único: só o usuário cria o token no painel da Cloudflare), `backup base` + `daily`
  para o R2, `restore-test`; `source-migrator-drop.sql`; revisar o Vault; trocar chaves expostas em chats; só depois considerar pausar o gerenciado.

## 12. Segredos de terceiros: essenciais x adiáveis

**Essenciais para abrir** (gerados no servidor): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, JWT.

**Adiáveis** (seus; a função fica degradada até você entregar; nenhuma impede login, leitura ou apontamento):

| Segredo | Funções | O que não funciona sem ele | Como obter |
|---|---|---|---|
| `SMTP_USER`, `SMTP_PASS`, `REPORT_FROM_EMAIL` | recover-password, send-report-email, send-scheduled-reports | e-mail de recuperação e relatórios por e-mail | cofre do dono / provedor SMTP |
| `RESEND_API_KEY`, `AUTH_EMAIL_FROM` | os mesmos | idem (se o envio for por Resend) | painel da Resend |
| `GOOGLE_OAUTH_CLIENT_ID`/`SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`, `GOOGLE_DRIVE_BACKUP_FOLDER_ID` | _shared/driveRetention, archive-production-history, drive-oauth-callback, drive-production-retention, sync-google-drive-archive | arquivamento no Drive; `DRIVE_CALLBACK` e o URI no Google Cloud Console mudam | Google Cloud Console + nova autorização |
| `TELEGRAM_BOT_TOKEN` | _shared, telegram-report-webhook, telegram-reports | relatórios no Telegram; re-registrar o webhook (`setWebhook`) | @BotFather |
| `ALLOWED_ORIGINS` | _shared (CORS) | já gravado pelo instalador (`LF_ALLOWED_ORIGINS`) | já definido |

Entrega: `LF_SET_FN_<NOME>=valor` num job e `LF_CMD=functions restart`. Apague o projeto Docker logo após o uso.
Um `LF_SET_*` com valor vazio é ignorado (não apaga o segredo que já existe): dá para deixar no formulário só os campos já preenchidos.
`functions restart` **recria** o contêiner do edge-runtime: `docker compose restart` (e `leoflow stack restart functions`) reaproveita
o ambiente da criação e não relê `functions.env`. Em 06/12 a senha do Gmail ficou gravada e a função seguiu sem ela até a recriação.
O SMTP do Gmail (`SMTP_USER`/`SMTP_PASS`) foi entregue em 06/12; a recuperação de senha usa esse caminho primeiro.

## 13. O que muda de endereço (PR do coordenador; NÃO aplicado neste branch)

Valores novos: `leoflow keys public` devolve a URL base e as chaves **públicas**. Use a **`sb_publishable_...`** como `VITE_SUPABASE_ANON_KEY`:
a anon legada do self-hosted não tem a claim `ref`, e `worker/copilot-core.mjs:60` só aceita anon com `ref` do projeto antigo ou `sb_publishable_`.
`<host>` abaixo = host oficial (seção 7, passo 7); `<ref-novo>` = primeiro rótulo do host (`srv2241651` ou `api`).

| Arquivo:linha | Hoje | O que o PR muda |
|---|---|---|
| `.github/workflows/deploy.yml:17` | `EXPECTED_PROJECT_ID: uozuzdfvnufsjsonswag` | trocar a checagem por host esperado (`EXPECTED_API_HOST: <host>`) |
| `.github/workflows/deploy.yml:219-221` | exige `host == <ref>.supabase.co` | comparar com `EXPECTED_API_HOST`; segredos `VITE_SUPABASE_URL=https://<host>` e `VITE_SUPABASE_ANON_KEY=sb_publishable_...` |
| `src/lib/runtimeEnvironment.js:1` | `PRODUCTION_PROJECT_REF = 'uozuzdfvnufsjsonswag'` | `'<ref-novo>'`: mantém as chaves de armazenamento local sem sufixo (`storageKeyForProject`, linha ~100) e preferências dos usuários |
| `src/lib/whatsappReports.js:50` | `projectRef !== 'uozuzdfvnufsjsonswag'` lança erro | usar `PRODUCTION_PROJECT_REF` (senão a tela de relatórios do WhatsApp quebra) |
| `src/lib/supabaseClient.js:133` | `iss` contém `https://<ref>.supabase.co/` | só afeta a migração única de sessão antiga; inofensivo (todos entram de novo de qualquer forma: JWT novo). Opcional: aceitar `https://<host>/auth/v1` |
| `worker/copilot-core.mjs:60` | anon com `ref` antigo | nada se o frontend usar `sb_publishable_`; se usar anon legada, aceitar `iss`/host novo |
| `worker/copilot.mjs:8`, `worker/copilot-agent.mjs:12`, `worker/copilot-pieces.mjs:4` | `DATABASE = 'https://uozuzdfvnufsjsonswag.supabase.co'` | `https://<host>` |
| `index.html:5` (CSP `connect-src`) | só o host antigo | acrescentar `https://<host>` e `wss://<host>`; manter o antigo até o fim do prazo de rollback |
| `index.html:40` (`preconnect`) | host antigo | `https://<host>` |
| `services/whatsapp-gateway/src/reports.ts:5`, `scheduled-reports.ts:5` (+README) | URL base e callback antigos | `https://<host>` e `https://<host>/functions/v1/whatsapp-report-schedules`; redeploy do Worker |
| `supabase/functions/_shared/driveRetention/oauth.ts:2` | `DRIVE_CALLBACK` antigo | `https://<host>/functions/v1/drive-oauth-callback` + URI no Google Cloud Console; depois `functions sync db` |
| 12 workflows com a URL fixa (`deploy`, `telegram-reports-ci`, `mes-alerts-dashboard-ci`, `sector-isolation`, `activity-report-mobile-ci`, `copilot-ci`, `people-capacity-ci`, `piece-drawing-ci`, `admin-batch-completion-ci`, `copilot-connectivity-ci`, `mobile-consultation-manual-reports-ci`, `pcp-v3-ci`) | testam a produção antiga | apontar para o novo depois da abertura (não bloqueia a virada) |
| `scripts/dashboard-goal-kpi-smoke.mjs`, `scripts/dashboard-sector-smoke.mjs`, `edge-worker/.env.example`, `.env.example`, `base44/functions/syncSupabaseProduction/entry.ts`, `services/mes-dashboard/secrets.example.toml` | URL antiga | `https://<host>` |
| `services/mes-api/config.mjs` | só aceita `*.pooler.supabase.com:6543` | item a confirmar (hospedagem desconhecida); não bloqueia: ninguém conectado como `mes_api` hoje |
| Worker `ac-prod2` (`wrangler.jsonc`, segredos) | desconhecido | `wrangler secret list`: se guardar URL/chave do Supabase, trocar |
| `20260901025000_collection_runtime_health_v9_2_2.sql:367` | URL antiga embutida | se reaplicada, rodar `LF_CMD=migrate rewrite-urls` |

## 14. Backups e restauração

| O que | Quando | Onde (sem R2 / com R2) | Retenção |
|---|---|---|---|
| `pg_dump -Fc` + pacote de segredos (`.env`, `functions.env`, `pgsodium_root.key`, globais) criptografado com **age** | diário 03:10 | `/opt/leoflow/backups` (3 cópias) / R2 `daily/` | local 3; R2 14 dias + mensal ~6 meses |
| `pg_basebackup` | domingo 04:30 | local (2 cópias) / R2 `base/` | R2 4 semanas |
| WAL (`archive_command` grava `.gz` no spool; pausável) | contínuo | spool local 8 dias / R2 `wal/<system_id>/` | R2 35 dias |
| Arquivos do Storage | diário 02:30 | só com R2 | espelho |
| `restore-test` | dia 2 do mês 05:00 | no servidor | alerta |

Sem R2 o monitor alerta `semr2` (lembrete). O snapshot da Hostinger e a origem gerenciada intacta cobrem o fim de semana. Recuperação de desastre
completa (servidor perdido -> novo com os dados) **não** foi ensaiada: `recreate` + chave `age` + `pg_restore` do `daily` + Storage; ensaiar antes de apagar a origem.

## 15. Segurança e riscos residuais

| Risco | Tratamento | Resíduo |
|---|---|---|
| Chave da API da Hostinger = root no VPS | lista branca, jobs apagados, nunca no repositório | aceito |
| `post-install.sh` legível na conta da Hostinger | sem segredos | nenhum |
| Segredos no `environment` do Docker Manager | `shred` ao iniciar, apagar o projeto | janela até o job iniciar |
| Política temporária do Storage na origem | só SELECT, só `anon`, exige token de 256 bits no cabeçalho `x-lf-mig`, fechada ao fim de cada cópia; testada (sem token/errado 400, escrita negada) | token vazado enquanto aberta = leitura dos arquivos |
| Dump da origem via `sslmode=require` | role temporária de leitura, senha aleatória | sem verificação da cadeia |
| Docker publica portas por cima do ufw | só o Caddy publica 80/443 | monitorar `ports` |
| sqlgate | seção 4.2 | token vazado dentro da janela |
| Perda do disco sem R2 (fim de semana) | origem intacta + snapshot + dumps locais | dados escritos no novo desde a abertura (configurar R2 em 1 semana) |
| MFA não copiado | preflight conta os fatores | usuário com MFA entra sem ele até recadastrar |

## 16. A CONFIRMAR (o que restou)

1. DNS `srv2241651.hstgr.cloud` -> `189.12.103.2` (seção 7, passo 6/7). O `migrate preflight` confere sozinho.
2. IPv6 de saída do VPS: o `preflight` cai para o pooler sozinho se não houver.
3. Hospedagem de `mes-api`/`mes-dashboard` e segredos do Worker `ac-prod2`: não bloqueiam.
4. URLs gravadas em colunas de dados: `migrate scan-urls` no ensaio.
5. Tempos reais de dump/restore/storage: medidos no ensaio.

## 17. O que você precisa fazer (mínimo)

1. Autorizar o início da virada e fazer um login de teste num preview (seção 9, passo 10).
2. Guardar uma linha da chave `age` no gerenciador de senhas (30 s).
3. Só se o DNS do nome da Hostinger falhar: criar `api.leoflow.net` A `189.12.103.2` (nuvem cinza).
4. Depois: segredos de terceiros (seção 12) e R2 em até 1 semana.

## 18. Ambiente de teste no mesmo servidor (desde 02/01/2027)

O banco do site de teste (teste.leoflow.net) saiu do branch `capacity-test` do Supabase gerenciado e roda neste servidor
como uma **segunda instância**, isolada da produção:

| | Produção | Teste |
|---|---|---|
| Pasta / projeto Docker | `/docker/supabase` / `supabase` | `/docker/supabase-teste` / `supabase-teste` |
| Contêineres | `supabase-*` | `lfteste-*` (o monitor da produção não os vê) |
| Segredos | `/etc/leoflow` | `/etc/leoflow-teste` (chaves JWT, senha do banco e publishable **próprias**) |
| Portas no host | 80/443 (Caddy) e loopback | **nenhuma** |
| Entrada pública | Caddy da produção | o mesmo Caddy, host `teste.189-12-103-2.sslip.io` -> `lfteste-envoy:8000` |
| Recursos | sem limite | CPU e memória limitadas (`compose/docker-compose.teste.yml`); Postgres com 768 MB |
| WAL / backups | spool + R2 / diários | sem envio de WAL (spool próprio com `PAUSED`) e sem backups |

- **Como operar:** o mesmo job `lf-*`, com `LF_INSTANCE=teste` no `environment` (ex.: `LF_INSTANCE=teste` + `LF_CMD=sql`).
  `LF_CMD=teste status|install|keys|route on|off` é o script `bin/leoflow-teste`.
- **Por que o Caddy usa `supabase-envoy:8000`:** o Caddy da produção entra na rede do teste, e lá o nome de serviço `api-gw` é o
  gateway DO TESTE. Pelo nome do contêiner (único no Docker) não há como a produção cair no teste. O teste do kit confere isso.
- **Se o Caddy da produção for recriado** (`stack up`), ele perde a rede extra; o `hosts-fix` (cron a cada 15 min) religa.
  Para religar na hora: `LF_CMD=teste route on`.
- **Edge Functions do teste:** não há publicação automática (o cron do `functions auto` é só da produção); use
  `LF_INSTANCE=teste` + `LF_CMD=functions sync repo <ramo>`.

## Apêndice A. Comandos `leoflow` (uso em jobs: `LF_CMD=<comando>`)

`stack render|up|down|restart|ps|logs|pull|wait` | `kit apply|update` | `psql` `sql` | `ports` `doctor` `status` `hosts-fix` | `log [linhas] [prefixo]` | `secrets set` |
`sqlgate on [h]|off|status` | `unban` | `domain set <host>[,<host2>]` | `keys public` | `age-key export` | `backup daily|base|storage|prune|restore-test|list` |
`migrate preflight|inventory|prepare|dump|copy-managed|restore|post|vault|storage-probe|storage-rest|storage-meta|storage|analyze|verify [--strict]|all|freeze-check|cron-enable [ids]|delta [baseline]|reset|scan-urls|rewrite-urls` |
`functions sync repo [ramo]|auto|schedule on|off|sync db <sha256>|sync url|status|restart|keygen` | `smoke [local|public]`.

## Apêndice B. Arquivos do kit (`infra/hostinger/`)

`post-install.sh` (gerado) | `installer.sh` | `build-post-install.sh` | `VERSIONS` | `compose/` (override, Caddyfile, `pg_hba.conf`) |
`bin/` (`leoflow`, `leoflow-migrate`, `-backup`, `-wal-ship`, `-monitor`, `-functions`, `-smoke`, `lib.sh`) |
`sql/` (inventário, guarda de RLS, objetos gerenciados, role de migração, congelar/descongelar, política temporária do Storage) | `jobs/lf-exec.yml` | `.env.example` |
`tests/run-tests.sh` (sintaxe, shellcheck, YAML, merge, portas, segredos, carga, invariantes da revisão), `tests/migrate-native-test.sh` (dois clusters PG16)
e `tests/storage-rest-test.sh` (Docker: política temporária + cópia do Storage ponta a ponta).
