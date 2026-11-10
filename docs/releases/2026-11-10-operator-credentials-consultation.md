# Senha de coleta e atualização da consulta — 10/11/2026

O cadastro de operadores falhava com `HR_RESOURCE_OUTSIDE_SECTOR` quando o
administrador tinha um filtro de equipe em Pessoas e editava um operador do
mesmo setor fora desse filtro. O diretório e a gravação agora usam a mesma
autorização administrativa, preservando a associação real ao setor, as
permissões de cadastro e as restrições de equipe dos supervisores. A
visualização de Pessoas e férias mantém seus filtros. Matrículas, senhas e
vínculos existentes não são alterados pela migração.

A consulta filtrada podia buscar uma revisão no resumo e tentar ler a página
depois de outra coleta já ter mudado essa revisão. A recuperação agora lê o
resumo e a página filtrada no mesmo snapshot PostgreSQL, por uma RPC `STABLE`
e `SECURITY INVOKER`. O navegador aproveita a página recebida, conserva o
cursor/filtro e espera o próximo intervalo antes de validar outra revisão.
Se a recuperação falhar, o erro volta a aparecer com a opção de tentar de novo.
Os leitores antigos e a validação de revisão de exportações são preservados.

## Implantação

Aplicar antes de publicar a interface:

- `20261110143624_operator_credential_scope.sql`
- `20261110143633_order_consultation_atomic_view.sql`

A primeira migração confere as definições anteriores antes de modificar as
duas funções. Há SQLs de reversão correspondentes; reverter a interface antes
de remover a RPC nova. A publicação usa os gates existentes do repositório.

## Validação

- Cadastro: reprodução do erro anterior, redefinição para matrícula com zeros
  à esquerda, preservação da senha quando não solicitada, idempotência,
  auditoria, conflito de revisão, administrador inativo, supervisor e setor
  diferente em banco isolado.
- Consulta: equivalência das linhas e totais, leitura após uma coleta, cursor,
  permissão e setor em banco isolado; testes React de atualização e paginação.
- Navegador: cenários sintéticos de desktop e celular, com serviços
  interceptados, incluindo atualização da revisão enquanto um filtro está
  aberto. Não representam ensaio de capacidade com múltiplas sessões reais.
- Lint, TypeScript e build de produção.

Os logs também mostraram timeouts do trabalhador de projeção das coletas.
Essa rotina não é alterada aqui; esta correção trata o bloqueio do cadastro
e a disputa de revisões na leitura da consulta.
