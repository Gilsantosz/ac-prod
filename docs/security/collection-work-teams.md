# Coleta por equipe e Gamificação por produção

## Contrato
O login produtivo mantém um responsável pelo apontamento e permite até 19 colaboradores adicionais. Cada integrante confirma nome/login e matrícula. O banco autentica todos e retorna somente a interseção de células e máquinas autorizadas. A composição fica imutável no `operator_session_id`; trocar integrantes ou posto requer encerrar e iniciar outra sessão. As matrículas adicionais não são guardadas na sessão, na fila ou no histórico.

`collection_work_teams` registra integrantes por UUID e nome no momento do login, responsável, célula/máquina confirmadas, turno, início, limite de validade e encerramento. Não concede permissões de produção, administração ou setores. O login da reposição continua separado. Nenhum cadastro ou vínculo de produção é criado automaticamente.

## Contagem
`production_entries` continua sendo o único livro quantitativo. Coletas fornecem a sessão pelo evento correspondente ao `client_event_id`; baixas por volume usam a sessão canônica já gravada nos metadados de `manual_production_records`. Esses registros são unidos ao apontamento, não somados novamente.

A mesma dupla tem chave estável mesmo invertendo o responsável no próximo login. Equipes de três ou mais não entram na classificação de duplas. Registros antigos não recebem integrantes retroativos: com UUID identificado, permanecem individuais; sem identidade, entram apenas no total da célula. Um reenvio/projeção atrasado mantém a sessão original encerrada, não passa à equipe atual.

A classificação individual distingue **produção solo** e **parcela em equipe**. A parcela é o volume coletivo dividido igualmente entre participantes (`equal_share_v1`), não uma medição física do trabalho individual. A ordenação inicial é por produção solo; a tela permite incluir o rateio de forma explícita. O total da célula nunca é multiplicado. Quantidades físicas decimais e unidades permanecem separadas. Não há conversão de peças em metros/chapas sem medição.

O novo ranking consulta o mês inteiro no servidor (intervalo exclusivo de até 31 dias) e tem atualização periódica de 30 s e botão manual. A visão anterior de metas/conquistas permanece separada e identificada como baseada nos últimos 2.000 apontamentos. Os indicadores do Painel não mudam nesta entrega.

## Segurança e desempenho
As novas consultas são SECURITY INVOKER e combinam o cadastro de equipes protegido por RLS com as políticas existentes das fontes. Erro de autorização/refresh retira o ranking, sem fallback global. O histórico é enriquecido em lotes de até 100 IDs; falha na consulta de equipe não esconde a leitura nem trata informação local como confirmação do servidor.

A contenção entre logins é serializada somente em login/contexto. Não há nova RPC nem trigger por bipagem no caminho rápido. A sessão de equipe fica limitada ao menor prazo entre seus participantes; encerramento/revogação e desativação de integrante mantêm o vínculo histórico. Não confundir os testes de concorrência de login com capacidade sustentada de leitores/servidores.

## Homologação e instalação
Executar `bash scripts/test-collection-work-teams-db.sh`. O teste usa PostgreSQL 17.6 descartável, sem rede/portas, dados sintéticos, políticas representativas e implementações de login/contexto extraídas das migrações do repositório. Inclui sessão solo, duo/trio, credenciais, escopo, alterações proibidas, atribuição de coleta/volume, >2.000 registros, concorrência de duas conexões, expiração e rollback. Não é cópia completa do banco produtivo nem substitui homologação operacional.

Executar a suíte completa e `node scripts/collection-teams-smoke.mjs`; o navegador usa componentes reais com transporte e dados sintéticos e chamadas externas bloqueadas. Validar tema claro e escuro, integrantes, histórico, filtros e autorização.

Aplicar a migração somente depois das validações. Confirmar `get_collection_teams_release_v1` com `ready=true` e `release_version=20260928_collection_teams_v1` antes da integração/publicação. O workflow do Pages exige esse marcador; o Workers Builds é independente e requer a conferência direta antes do merge. Preservar a situação atual do controle por setor: a leitura de produção em 28/09/2026 03:39 UTC encontrou `enforced=true`; esta entrega não altera a decisão já tomada pelo administrador.

## Reversão
Coordenar a reversão do frontend e encerrar as sessões coletivas antes de executar `supabase/rollbacks/20260928030000_collection_work_teams.sql`. A reversão desabilita novos logins de equipe e remove somente os triggers novos, sem apagar equipes ou produção. O marcador retorna `ready=false`. Funções originais de coleta/login/contexto não são sobrescritas pela implantação.

## Status
Código em homologação. Não considerar esta documentação uma confirmação de instalação em produção, merge ou publicação. Os resultados e a confirmação final serão registrados na PR correspondente.
