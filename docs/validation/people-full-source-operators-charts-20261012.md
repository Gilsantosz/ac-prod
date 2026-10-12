# RH, base LSM integral e gráficos — 12/10/2026

O cadastro de operadores permite selecionar uma identidade de RH pelo UUID e pela matrícula corporativa, preencher nome, função, célula autorizada e turno, e salvar o vínculo na mesma transação do operador. A matrícula corporativa permanece separada do PIN. A consulta exige gestão de operadores e a autorização específica de RH no setor selecionado.

Colaboradores podem ser retirados do cadastro ativo e reativados pelo editor. Planejamentos de férias podem ser excluídos por cancelamento; nenhum histórico, vínculo, período ou registro definitivo é apagado. Planejamento sem data tem ações para definir datas ou excluir a intenção, com revisão e recibo próprio.

Os gráficos de barras (situações de férias), pizza (lotação atual) e linha (pessoas distintas por mês) possuem links acessíveis para suas origens. Os links preservam setor, pessoa, células, turnos e o intervalo efetivo de cada mês. A unidade do gráfico de barras é registro; na linha é pessoa por mês, sem contar duas vezes uma pessoa com intervalos sobrepostos.

## Origem e reconciliação

O arquivo oficial compartilhado da aplicação LSM-Férias é a revisão 6, com 38 abas. SHA-256: `8ab834608845c46255d4c1c7000e6ba2cccec8c4838f8cde015b34b097d36db9`. O download foi comparado com a metadata da base compartilhada. O original e os recibos operacionais ficam em arquivos privados da tarefa; dados reais de RH não entram no Git.

A prévia encontrou 43 matrículas e admissões correspondentes às identidades existentes. Os 16 lançamentos definitivos correspondem a 16 pedidos nativos únicos. A reconciliação conserva UUIDs, 43 contratos, 207 períodos e os 47 pedidos anteriores, preservando também o planejamento sem data na origem. Os lançamentos definitivos registram 9 concluídos, 6 aprovados/programados e 1 em andamento. Aprovações externas são fatos verificados da origem, sem habilitar concessão legal futura, pagamentos ou o saldo nativo por inferência.

As 38 abas completas são arquivadas com acesso específico de RH e exportação em JSON. Também ficam consultáveis as 9 capacidades, 108 demandas, 108 previsões mensais, 39 habilitações declaradas, 6 cenários, 9 roteiros, 9 referências de custos, 15 parâmetros e 43 saldos informados. Premissas industriais e valores projetados de 2027 permanecem identificados como referências. Não são importados como produção realizada no MES nem geram jornadas individuais ou competências críticas presumidas. A falta de calendário, escala diária e homologação legal permanece explícita.

## Verificação

- Typecheck, lint e build de produção passaram.
- Suíte completa: 245 arquivos, 1.677 testes unitários passaram.
- PostgreSQL 17 isolado: 133 verificações do domínio, 36 de concorrência e 38 da nova integração passaram; dados inteiramente sintéticos.
- Navegador: 12 fluxos existentes passaram; novos fluxos verificam gráficos/origens/consulta integral e exclusão confirmada com preservação do histórico.
- A nova migração mantém RLS fechado, wrappers públicos SECURITY INVOKER, autorização de propósito/setor reavaliada após locks, revisão otimista e idempotência. Nenhum PIN aparece no recibo ou no candidato de RH.

Rollback lógico: revogar as novas mutações com `supabase/rollbacks/20261012125800_people_capacity_lsm_source_operator_link.sql` e voltar o frontend. Arquivos de origem, fatos, identidades, revisões e recibos permanecem disponíveis para reconciliação.
