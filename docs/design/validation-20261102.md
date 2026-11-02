# Atualização visual e funcional do LeoFlow

Base: `54676129fea396a8c372e8d76e7ebcaa16617179`. Repositório `Gilsantosz/ac-prod`, branch `codex/leoflow-design-refresh-20261102`, checkout isolado `/private/tmp/leoflow-design-refresh-20261102`. Domínio de produção: `https://leoflow.net`; Worker `ac-prod2`; Supabase `uozuzdfvnufsjsonswag`. O diretório de Controle de Pessoas não foi usado para implementar esta alteração.

## Entrega implementada

- Tema claro e escuro compartilhado, navegação e página de login com arte original. Lembrar e-mail guarda somente o e-mail, após autenticação bem-sucedida; a sessão mantém seu contrato anterior.
- Consulta: cards reorganizáveis por arraste ou setas, Salvar/Cancelar/restaurar padrão e preferência por conta/setor no navegador. Resumo, categorias, avisos, seleção, baixas CSV, PDF, etiquetas e reposição continuam disponíveis.
- Conciliação CSV: formulário com mapeamento, declaração, resumo real do arquivo e progresso. Ler/reconhecer arquivo continua separado de gerar prévia e aplicar relatório. Reabrir recibo concluído mostra o estado salvo; novo arquivo volta ao fluxo pendente.
- Dashboard: configuração em modal com visibilidade, largura e ordem. Alterações ficam em rascunho; Cancelar/Escape não gravam; Salvar usa uma operação serializada. Arraste, tamanho e altura do grid seguem disponíveis.
- Reposição, posto, coleta e modo foco: nova hierarquia e indicadores, filtros e seleção; atalho Somente atrasadas, barra de impressão/seleção e liberação autorizada visível. Scanner, câmera, individual, volume, filas locais, retomada, parada, ocorrência, reprovação e histórico preservados.
- Pessoas/administração: operador com todos os campos e permissões anteriores, mostrar/ocultar PIN, férias com indicadores reais e simulação ao abrir aprovação, filtro de colaborador em ausências, busca/situação em setores e formulários no novo tema.
- Relatório operacional: formulário com resumo, filtros recolhíveis e validação de datas; todos os filtros anteriores mantidos. Logs: intervalo inicial/final com inclusão do último dia também na exportação, inclusive em transições de horário de verão. Plano 5W2H: Onde, custo e link de evidência usando colunas existentes, com validação de custo e protocolo HTTP/HTTPS.
- Copilot: permanece disponível, abaixo das camadas de modal e fora da barra inferior do celular.

Inventário por grupo de referência e contratos: [reference-function-matrix.md](reference-function-matrix.md). Não foram criadas migrations, infraestrutura, créditos ou novas integrações externas.

## Preservação

Os componentes de detalhes de consulta, qualidade, reposição e coleta mantêm o conteúdo e os handlers anteriores. Os hashes e a comparação do modal inline de consulta estão em [details-preservation.json](details-preservation.json); a comparação dos dez componentes de operação e dos 35 props, dez bindings e três efeitos do modo foco está em [operations-preservation.md](operations-preservation.md) e [operations-contract-preservation.json](operations-contract-preservation.json).

O tema novo é optativo dentro de `.leoflow-workspace`, `.leoflow-navigation` e `.leoflow-design-dialog`. Primitivas de Dialog e tokens globais do tema anterior não foram substituídos, preservando os portais de detalhes.

## Validação local aprovada

As suites abaixo têm sobreposição; os totais não devem ser somados como testes distintos.

| Área | Resultado |
| --- | --- |
| Layout, autenticação, tema e login | 39 testes aprovados |
| Operação/reposição | 75 testes em nove arquivos aprovados; 20 de histórico/foco repetidos após ajustes finais |
| Pessoas/administração | 61 testes em dez arquivos aprovados; cinco de operador repetidos após compactação |
| Consulta e organização de cards | 18 testes aprovados |
| Conciliação CSV | 64 testes aprovados, incluindo recibo concluído e novo arquivo |
| Auditoria e datas | Leitores, página e helper aprovados; helper verifica também meia-noite em transição DST no Chile |
| Dashboard, relatório operacional, qualidade, cards e logs — última execução conjunta | 23/23 aprovados, relatório JSON em `validation/focused-tests.json` |
| Chat/Copilot | 14 testes existentes aprovados |
| Verificação global | `npm run lint`, `npm run typecheck`, `npm run build` e `git diff --check` aprovados |

Browser Chrome real, com fixtures e rede de escrita bloqueada:

- Tema/login: quatro cenários, 390/1280 px e claro/escuro, contraste e isolamento dos tokens de detalhes.
- Modo foco: oito cenários, 390/1280 px, claro/escuro, fullscreen nativo e recusado, parada, histórico, ocorrência, reprovação, volume e Escape.
- Pessoas/admin: dois cenários, 1440 px claro e 390 px escuro; nenhuma mutação enviada.
- Consulta: seis cenários, incluindo quatro de organização claro/escuro e 390/1280 px e dois de navegação de lotes existentes.
- CSV: dois cenários, 1280 px claro e 390 px escuro; arquivo sintético, colunas, declaração, progresso, controles e rolagem. Nenhuma prévia ou relatório foi aplicado.
- Copilot: três tamanhos, modal acima do chat, painel dentro da tela e estado conservado ao cancelar outro modal.
- Smoke global de tema: 28 cenários aprovados após atualização das asserções ao novo visual. Verifica superfícies planas/12 px/ação cobalto no workspace e tokens/gradiente originais nos portais existentes, contraste mínimo 4,5:1, cores semânticas, navegação, persistência e sincronização entre abas. O primeiro check remoto ainda exigia o gradiente antigo nos cards; a correção foi restrita ao script de validação.
- Os testes existentes de navegação agora verificam conteúdo abaixo do novo cabeçalho desktop de 56 px, sidebar no topo, seletor habilitado e quiosque sem shell; dois cenários afetados passaram localmente. O formulário de operador agora é verificado pelo limite novo de 1024 px, margens, altura, acesso a todos os campos e rodapé; três tamanhos passaram. As asserções anteriores de y=0 e largura máxima de 580 px pertenciam à disposição substituída. Nenhum handler de produto mudou para corrigir essas verificações.

O workflow de isolamento distribui a mesma suíte em quatro shards, com um worker em cada e dependência da prova de fronteiras. A listagem completa foi comparada com a união das quatro partes, sem perda ou duplicata (`validation/browser-shards.json`). A suíte paginada continua separada no shard 1. Timeouts, retries e gate da conclusão de todo o workflow foram mantidos; o sucesso de dois grupos não libera o gate se outro falhar.

Capturas em `evidence/` representam dados sintéticos locais. Publicação, estado do banco e artefato servido são evidências independentes. Esta tarefa não retoma o ensaio de 200 sessões nem valida carga de produção.

## Publicação

Somente pelo PR e checks oficiais, merge com head esperado, gates do SHA de main e build Cloudflare do mesmo commit. O resultado final, SHA servido, builds e comandos de retomada devem ser registrados no checkpoint durável da conversa após a conclusão; este relatório local não é prova de publicação.
