# Verificação e correção da detecção de alertas — 10/10/2026

## Problema e comportamento corrigido

O diagnóstico era disparado somente na central de alertas. Para 4.817 peças, a busca de leituras exigia cerca de 97 consultas com listas de IDs na URL, além de carregar histórico. O usuário podia continuar vendo registros antigos enquanto a verificação permanecia pendente. A campainha e o dashboard agora compartilham uma verificação automática por usuário/setor autorizado, a cada cinco minutos enquanto a aplicação está ativa e ao reconectar. A central informa o horário da última verificação concluída ou um erro explícito, preservando os alertas já registrados.

A função aditiva `get_mes_diagnostic_readings_v1` retorna somente a leitura mais recente de cada peça, em POSTs de até 1.000 IDs. Ela usa SECURITY INVOKER, exige autenticação, permissão MES e acesso global às células do setor. Mantém as políticas RLS e não permite execução anônima. Qualquer consulta incompleta, mudança de setor ou erro impede a reconciliação; não baixa alertas usando dados parciais. A baixa manual e os gatilhos existentes não foram alterados.

A consulta de erros de coleta inclui todos os códigos tratados pelo diagnóstico, inclusive célula/etapa incorreta. Peças inativas ou substituídas não entram nas retenções. Um pedido com entrega prevista para hoje em Brasília não é tratado como vencido. A central permite filtrar gravidades alta e informativa, além de crítica e aviso.

A tabela real `automation_rules` possui `trigger_type`, `condition` e `action_type`, enquanto a interface usava `metric`, `operator`, `cell` e `action`. Um adaptador agora persiste e lê os campos reais. A regra existente de queda de eficiência é reconhecida e compara apontamentos manuais consecutivos da mesma célula, dia, turno e unidade, com meta explícita em ambos. Não cria uma referência de eficiência quando faltam dados comparáveis. A avaliação ocorre após a gravação, inclusive no reenvio da fila offline; falhar no alerta não repete a gravação da produção.

## Evidência inicial

Na conferência do setor LSM havia 618 registros históricos, sendo 568 pendentes: 344 erros de coleta, 146 grupos de peças retidas, 76 peças especiais e duas reposições pendentes. As assinaturas das 344 falhas e dos 146 grupos estavam presentes: o problema comprovado não era a ausência desses registros. O último diagnóstico registrado era de 08/10/2026. Duas peças já substituídas ainda constavam nas retenções. Não havia pedido vencido que justificasse criar um novo alerta de atraso na data da conferência.

## Validação

- Suíte completa: 204 arquivos, 1.292 testes aprovados.
- Testes específicos de alertas, automações, permissões, entradas e fila offline: 69 aprovados.
- Banco isolado: 13 verificações da nova RPC e 29 do ciclo de vida de alertas, incluindo RLS, setor, invoker, ausência de execução anônima, limites e baixa manual.
- Playwright: quatro cenários, incluindo contagem/paginação acima de 1.000 alertas, troca de setor e diagnóstico fora da central sem duplicação ao navegar.
- Smoke visual de páginas e detalhes reais: 390 e 1.280 px, temas e filtros.
- Lint, typecheck, auditoria estática do rollout, secretlint e auditoria das dependências de produção aprovados.

Reproduzir com os comandos de `.github/workflows/mes-alerts-dashboard-ci.yml`, `npm test -- --maxWorkers=4`, `npm run lint`, `npm run typecheck` e `python3 scripts/audit_collection_rollout.py --repo .`. Os testes de navegador usam dados sintéticos e bloqueiam conexões externas não simuladas.

## Implantação e reversão

Migração aplicada: `20261010195811_mes_alert_diagnostic_readings.sql`; arquivo alinhado ao registro remoto. A função de reconciliação existente conservou o hash `62d137c53ac8fb5152356e52ab1bf0dc`. A verificação de segurança manteve os mesmos cinco apontamentos anteriores, sem apontamento novo para a RPC.

Para reverter, publicar primeiro o frontend anterior e depois executar o rollback correspondente em `supabase/rollbacks`. O rollback remove somente a função de leitura; não remove histórico, alertas ou dados produtivos. A detecção automática descrita depende de uma sessão ativa da gestão autorizada. Esta alteração não implanta um monitor independente de navegador nem novos envios externos.

## Ajuste após validação em produção

O teste real da primeira publicação identificou timeout na consulta de peças: cada página repetia a contagem completa e a política de setor por registro, até exceder o limite de oito segundos do papel autenticado. O log PostgreSQL de 10/10/2026, 20:05:31 UTC, identificou a consulta e `private.ws_matches_in_sector`. A tela exibiu a falha e conservou os 568 alertas; não reconciliou com dados parciais.

A segunda função aditiva, `get_mes_diagnostic_pieces_v1`, retorna a fotografia completa de peças elegíveis em uma única instrução e um único resultado JSON, sem contagens/offsets repetidos. Usa SECURITY INVOKER sobre a tabela com RLS, exige o mesmo acesso MES e global ao setor, limita a 20.000 peças e sinaliza resposta incompleta acima disso. A exceção de timeout é restrita a essa função (25 segundos); o limite geral dos papéis não foi alterado. A consulta cliente termina em até 30 segundos. Peças concluídas, canceladas, expedidas, substituídas e inativas ficam excluídas na origem.

Além das validações anteriores, oito testes do contrato cliente e 12 verificações de banco isolado comprovam fotografia completa, limite, setor/RLS, ausência de execução anônima e exclusão de peças substituídas/inativas. O rollback adicional remove somente essa função após reverter o frontend.

Migração complementar aplicada e alinhada ao ledger remoto: `20261010200948_mes_alert_diagnostic_complete_pieces.sql`. A leitura em transação somente leitura, sob papel autenticado e contexto LSM, retornou `complete=true`, 4.815 peças em aproximadamente 5,6 segundos incluindo a chamada da ferramenta. Isso verifica o caso real; não representa homologação de capacidade ou SLO.

## Regra legada sem setor e resultado real

A conferência da tela Automações mostrou que a regra original estava invisível. A regra criada em 01/06/2026 precedia os setores e não tinha registro em `private.ws_ownership`; a política restritiva de setor a excluía das leituras autenticadas. Foi recuperado o vínculo da única regra legada `Aviso de Queda de Produtividade` ao LSM, onde os dados legados de produção/alertas estão atribuídos. A migração `20261010201936_legacy_productivity_alert_rule_scope.sql` resolve o setor e a regra por chaves naturais e configuração original, rejeita ambiguidades/conflitos e não modifica regras de outros setores. Usa o valor `linked` permitido pelo catálogo e grava a proveniência em `system_audit_logs`. O rollback exige a evidência de auditoria desta recuperação e a regra ainda sem alterações. Dez verificações isoladas cobrem vínculo único, conflitos, preservação do outro setor, idempotência e auditoria preservada.

O diagnóstico real concluiu fora da central em 10/10/2026 às 17:17:11 (Brasília). Permaneceram 567 alertas: 344 erros de coleta, 145 grupos de retenção, 76 peças especiais e duas reposições. As retenções somam 4.815 peças; um grupo que continha somente duas peças substituídas foi normalizado. A suíte final passou em 205 arquivos/1.300 testes; o ajuste final também passou nos quatro cenários Playwright. Não foi criado apontamento produtivo sintético nem enviado alerta externo para testar a regra.
