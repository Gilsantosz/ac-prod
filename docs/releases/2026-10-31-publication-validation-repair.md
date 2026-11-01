# Recuperação da publicação de Leo Flow

O Cloudflare já consegue consultar os gates privados com o segredo de build `GH_TOKEN`. O build `203ae0b8-4cc1-4d77-a1b1-196d9682d096` compilou o frontend e bloqueou corretamente a publicação do commit `c61c74af530e6dacbd40e86ef8e0131d98339f48` pelos resultados do GitHub Actions.

Foram corrigidos os testes que ainda descreviam contratos anteriores às otimizações: preparo assíncrono de CSV/imagens, validação de duplicidades recolhida, cálculos em Worker, busca unificada e leitura limitada, consultas de desenhos com provedor de cache e invalidação em segundo plano. As verificações funcionais e de isolamento foram mantidas. Nenhum código de produção ou política de acesso foi modificado.

Os testes de navegador agora usam as views de rastreabilidade ativas e a etapa Furação; distinguem assinaturas de produção das assinaturas de identidade; verificam a recuperação por revisão e o diagnóstico na central MES; e acompanham o catálogo atual de rotas e os controles de importação. O smoke de equipes tem configuração Vite própria, evitando herdar a entrada PWA do aplicativo no diretório sintético. As capturas usam a saída portátil do Playwright.

O workflow de isolamento mantém todas as verificações do banco, lint e tipos. Sua bateria completa de 144 testes de navegador passa a ser distribuída em dois jobs independentes, com um worker em cada shard, as mesmas tentativas e evidências separadas. Nenhuma validação foi desativada; o workflow só aprova quando todos os jobs passam.

Validação local anterior à publicação:

- 245 testes nos dois comandos Vitest do workflow de carregamento de arquivos.
- 91 testes focados de consultas, indicadores e pessoas.
- ESLint nos arquivos alterados; sintaxe dos scripts e YAML do workflow.
- Descoberta dos 144 testes de navegador e catálogo de 45 rotas, incluindo redirects.
- O smoke de equipes compilou seus componentes. A execução visual permanece sujeita ao runner do GitHub: o ambiente local não conseguiu obter o Chromium pelo CDN.

O comando de produção permanece `node scripts/deploy-leoflow-gated.mjs`. A publicação exige o SHA atual de `main`, os gates aprovados desse commit e a identidade do frontend compilado. Builds antigos com falha não são usados como aprovação de release.

## Preparação do job de comprovação

A execução `41252966470` aprovou os testes unitários, SQL, lint, tipos, auditoria e build. O job seguinte não possuía checkout e falhou ao localizar `scripts/assertPeopleRelease.mjs`. Foi adicionado checkout do mesmo commit e Node 22 antes da comprovação; a consulta somente de leitura com papel `anon` confirmou o marcador público de Pessoas pronto, com as versões exigidas.

A bateria unitária completa passa a executar em quatro shards obrigatórios. O job de qualidade mantém seu nome e todas as demais verificações, dependendo da aprovação dos quatro shards. O sequenciador real do Vitest distribui os 463 arquivos em 116/116/116/115, sem duplicidade ou omissão. A comprovação do banco continua dependendo da qualidade, e a publicação continua dependendo dessa comprovação.

Os testes completos de navegador também alcançaram casos antigos que antes ficavam após o limite de tempo: as respostas simuladas de operadores passam a incluir o diretório de colaboradores do setor atual; o teste de 30 mil linhas confirma que a mesma análise em Worker é reaproveitada ao navegar; e o teste de painel verifica atualização por mudanças reais de revisão. Os critérios funcionais e de isolamento permanecem.

Validação da correção final: quatro execuções reais do Vitest aprovaram os 463 arquivos e 4.078 testes, com união dos relatórios conferida sem omissão ou duplicidade. Os 17 cenários de gestão de operadores, troca de setor e painel passaram em Chromium local, assim como os seis cenários de navegação e importação, incluindo prévia real de 30 mil linhas, um único Worker preservado ao navegar e nenhuma gravação produtiva. O navegador temporário não altera dependências do aplicativo nem a configuração do CI.
