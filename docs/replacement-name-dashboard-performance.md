# Pesquisa por nome e leitura das conclusões por CSV

## Comportamento

- Reposição e posto: opção **Nome da peça**, com busca parcial e sem distinguir acentos em português (`regua` encontra `RÉGUA`). Todos os campos também inclui o nome.
- A página e a exportação consultam a mesma função paginável. Status, prioridade, abas e contagem são aplicados pelo servidor. A busca não depende de reunir uma lista de IDs de todas as peças.
- `search_replacement_orders_by_name_v1` é SECURITY INVOKER; mantém RLS de reposições e peças. Nenhuma permissão de mutação foi adicionada. Códigos nos modos específicos continuam exatos.
- O runtime trata a nova consulta como leitura cancelável na troca de setor.

## Painel

O painel diário consulta também a janela que alimenta os gráficos semanais/mensais. A consulta auditada mantinha snapshots completos de produção em várias CTEs e nas ordenações por peça/etapa. Um plano real mostrou mais de 60 mil blocos temporários gravados. As mudanças são:

1. Excluir previamente lotes sem nenhuma conclusão no período, mantendo os relatórios históricos dos lotes candidatos para deduplicar a primeira conclusão.
2. Reutilizar a atribuição canônica do setor da peça após validar ator ativo e autorização do setor; peças legadas sem atribuição continuam passando pelo helper original. A migração confere o hash real desse helper antes de alterar a consulta.
3. Copiar para as etapas intermediárias somente os campos de snapshot usados pela projeção. Os snapshots de auditoria armazenados não são alterados.

Não há alteração de unidades, data da conciliação, deduplicação, cobertura B1, regras de sobreposição ou cálculo de área líquida. Consumo físico de chapas continua desconhecido quando não foi medido. As migrações possuem rollback pareado e conferência de versão, proprietário e ACL.

## Validação de 19/10/2026

- 108 verificações PostgreSQL isoladas de métricas: resposta completa idêntica antes/depois da projeção reduzida; repetição em outro dia; B1; setor/célula; ator inativo; registros malformados; legado; ausência de mutações; rollback.
- 25 verificações PostgreSQL da busca: nomes com acento, substituta, paginação acima de 50 resultados, códigos, texto literal, RLS, anon negado e rollback.
- 7 verificações do runtime de setor, incluindo cancelamento da pesquisa na troca de setor.
- 53 testes Vitest de reposição, busca, exportação e métricas; lint, typecheck, build e secretlint.
- Produção, leitura como perfil operacional: `regua` encontrou 20 reposições; contagem + amostra em aproximadamente 995 ms.
- Produção, janela de gráficos de 24/09 a 01/11: aproximadamente 7.512 ms antes das otimizações de propriedade/projeção e 4.621 ms depois, com cobertura idêntica: 5.847 peças físicas e 26.405 operações aditivas. Medições pontuais, sem teste de capacidade global.
- No navegador, painel de 19/10 carregou 5.109 operações por CSV e os gráficos por célula sem o alerta de falha.

As leituras SQL de comprovação foram encerradas com uma exceção deliberada para rollback. Nenhum relatório, leitura de coletor ou apontamento fictício foi persistido.
