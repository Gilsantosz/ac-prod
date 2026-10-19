# Carregamento do Painel — 19/10/2026

A abertura do Painel aguardava a projeção auditada das baixas CSV de todo o histórico mensal. A consulta inicial autenticada chegou a 8.059 ms; o plano produzia 42.669 blocos temporários. As etapas multiplicavam cópias dos snapshots por peça e por operação.

O Painel agora consulta primeiro o período selecionado. No modo diário, o histórico começa após a resposta do dia e termina na véspera, sem duplicidade na composição do acumulado mensal e da tendência semanal. A tela informa o carregamento ou a falha do histórico separadamente. Atualização manual, cancelamento por troca de contexto e invalidação das consultas permanecem ativos.

A migração reduz os campos carregados por operação, recupera o snapshot pelo identificador primário da decisão somente na medição e incorpora a mesma validação numérica na consulta, evitando chamadas repetidas ao executor de funções SQL. As permissões e todas as regras de auditoria permanecem verificadas no servidor.

Validação:

- Resposta completa da consulta anterior e da nova comparada em uma transação somente de leitura com snapshot consistente: igualdade integral.
- 109 verificações SQL em Postgres isolado: permissão, setor, roteirização, sobreposição, duplicidade, medidas, dados malformados e reversão.
- 35 testes de frontend: recortes de datas, viradas de mês/ano, ano bissexto, cancelamento, recuperação e orçamento de atualização.
- Consulta diária autenticada após a migração: 2.949 ms no banco. O tempo medido não inclui rede, renderização ou garante desempenho sob qualquer carga.

Banco: `20261019223327_dashboard_csv_priority_loading.sql`. Há reversão protegida pelo hash da definição correspondente. A migração não modifica peças, leituras, conciliações ou registros de produção.
