# AC.Prod2 — metas, indicadores, setores e modo TV

## Entrega

Implementação na branch `codex/dashboard-sectors`, baseada em `origin/main` (`2419c65`). O checkout original com alterações locais foi preservado. As duas migrações foram instaladas no Supabase em 27/09/2026 às 23:16 UTC, mantendo o controle em preparação. A integração e publicação do frontend são acompanhadas pela [PR #108](https://github.com/Gilsantosz/ac-prod/pull/108); a confirmação exige correlacionar o commit integrado à versão ativa do Cloudflare com 100% do tráfego.

## Comportamento

- Produção e metas usam o cadastro vigente em `production_daily_goals`, por data, célula, turno e unidade. A meta não é multiplicada pela quantidade de apontamentos. Medições físicas decimais têm prioridade sobre o campo inteiro legado.
- O painel seleciona inicialmente uma unidade com produção e abandona uma unidade que não existe no novo setor. Peças sem medição de metros/chapas continuam sendo peças; o painel explica quando uma meta não é comparável.
- OEE produtivo usa capacidade nominal e horas explicitamente cadastradas do turno completo. Disponibilidade, performance e qualidade são ponderadas pelo tempo ideal. Ausência de base, paradas inválidas, calendário sem turno e volume acima da capacidade suspendem o percentual com uma explicação.
- Qualidade por célula usa peças produzidas e refugos apontados. As não conformidades aparecem separadamente, pela data de registro no fuso de São Paulo; não são somadas aos refugos nem apresentadas como peças únicas.
- Gráficos de barras, linhas e pizza receberam superfícies, cores, legendas e contraste comuns aos temas claro/escuro. Respeitam a preferência por movimento reduzido.
- Os quatro cantos de cada painel têm áreas transparentes para arrastar, com cursor de mão. Existe alternativa por teclado. Conteúdo e campos dentro do painel continuam clicáveis.
- O modo TV mantém os mesmos cálculos, aumenta a hierarquia dos KPIs, preserva o setor e alterna páginas a cada 20 segundos, com pausa e navegação manual. Também acompanha a mudança de dia.

## Cadastro e ativação

Após a implantação conjunta de banco e frontend, o administrador acessa **Administração → Setores**. O formulário permite criar/editar nome, descrição, situação, células, operadores e pessoas autorizadas. Cada célula pertence a um setor; células já alocadas são indicadas e bloqueadas para outro vínculo.

O usuário optou por fazer os cadastros pela tela. Por isso, a instalação começa em **preparação**, preservando o acesso anterior das equipes. Depois de cadastrar e revisar os vínculos, o administrador usa **Ativar controle por setor** e confirma a contagem de contas que ficarão sem autorização. Vincular um operador não autoriza automaticamente sua conta.

Após ativação, painel e TV oferecem apenas os setores autorizados. Administradores ativos têm visão geral. A autorização é verificada no banco, inclusive para consultas diretas e agregados globais; não depende apenas do seletor da interface. Revogação confirmada no servidor remove a visão global mesmo que o perfil local ainda diga administrador. Erro ao validar o acesso bloqueia os indicadores.

As duas migrações, a matriz de rotinas, os limites do isolamento e a reversão estão em [sector-access-release.md](security/sector-access-release.md). A coleta restrita retorna volumes registrados na célula/posto. Quantidades previstas ou pendentes sem planejamento próprio por célula permanecem indisponíveis, sem reutilizar totais globais de uma etapa.

## Validação reproduzível

```sh
npm ci
npm run lint
npm run typecheck
npm run test:unit -- --maxWorkers=4
npm run build
npm run security:check
python3 scripts/audit_collection_rollout.py --repo .
node scripts/dashboard-goal-kpi-smoke.mjs
node scripts/dashboard-sector-smoke.mjs
bash scripts/test-sector-access-db.sh /tmp/sector-baseline-schema.sql
```

Os testes de navegador usam as telas reais com dados sintéticos e bloqueiam chamadas ao Supabase. Cobrem larguras de 390 e 1280 pixels e TV 1920×1080: troca de setor altera produção/metas, data permanece, revogação retira dados, exportação Excel reabre, unidade física não é inventada, cadastro/edição conserva vínculos e versão, ativação exige confirmação, arraste funciona com mouse e teclado, campos continuam clicáveis e não há rolagem horizontal. As capturas são geradas em `artifacts/dashboard-sectors` e `goal-kpi-artifacts`. A rodada final cobre 30 cenários nos temas claro e escuro: painel em 390/1280 pixels, todas as oito páginas de TV e cadastro/editor de setores em celular e desktop. As 16 telas de TV cabem em 1920×1080 sem corte vertical; os gráficos são aguardados até renderizar o SVG. Contraste de texto secundário nos cartões: 4,83:1 no tema claro e 7,52:1 no escuro.

A suíte completa passou com **164 arquivos e 1.046 testes**, usando quatro workers. Uma execução anterior, concorrente com builds, excedeu o timeout de cinco segundos em uma interação; a reexecução com concorrência controlada passou sem relaxar a asserção ou o timeout. Lint, typecheck, build, auditoria estática do rollout e os dois scripts de navegador passaram. `security:check` passou no limite configurado (nenhuma vulnerabilidade alta/crítica e nenhum segredo detectado); o audit continua informando uma vulnerabilidade moderada preexistente em `fflate`. O build mantém os avisos conhecidos de tamanho de chunks.

Após acrescentar a proteção de publicação, os **15 testes adicionais** do contrato de release passaram, executando o shell real extraído do workflow com uma resposta HTTP local simulada. Cobrem versão exata, booleano estrito, JSON inválido, falhas de rede/HTTP/timeout e a dependência obrigatória entre validação do banco e publicação. O lint desse teste e a auditoria estática do workflow também passaram.

O harness SQL usa um contêiner PostgreSQL 17 independente, sem rede, e um esquema sem dados. Aplica as duas migrações, testa preparação, ativação, RLS e RPCs com identidades distintas, executa rollback e confere as definições restauradas e a preservação do cadastro. Não testa capacidade sustentada nem substitui homologação operacional no ambiente de implantação.

A execução final passou com **86 verificações SQL** e **duas consultas anônimas ao marcador de release**: disponível após a instalação e indisponível após a reversão. O [resultado e os hashes das migrações](security/sector-access-validation.json) identificam os arquivos efetivamente testados.

## Situação de liberação

Homologação isolada, instalação das duas migrações e pós-instalação em produção concluídos. O [relatório do banco real](security/sector-production-validation.json) confirma `ACTIVE_HEALTHY`, marcador pronto, controle desativado, cadastros vazios, contagens de produção/metas preservadas e acesso anônimo negado às informações de setor. O workflow do GitHub Pages consulta `get_dashboard_sector_release_v1` e exige `ready=true` e a versão `20260927_dashboard_sectors_v1` antes de liberar a publicação. O marcador expõe somente a versão instalada, sem dados de produção ou identidade. O Workers Builds do Cloudflare é independente desse workflow: seu pré-requisito foi conferido diretamente antes da integração. A publicação é validada pela cadeia commit do GitHub → versão criada pelo check Cloudflare → deployment ativo com 100% do tráfego.

A publicação precisa manter o controle em preparação para o administrador cadastrar os vínculos. A ativação das restrições é uma ação posterior na nova tela. Nenhum setor, vínculo ou concessão de produção foi criado automaticamente.
