# Consulta de lotes: carregamento no perfil de embalagem

Data: 16/10/2026. Migração: `20261016212243_consultation_item_source_read_performance`.

## Problema e correção

A página pesquisava lotes, mas o carregamento das peças podia exceder o tempo limite do PostgREST para o perfil operacional de embalagem. A consulta inclui a origem PCP de cada peça para recuperar o código de usinagem. Na política de leitura de `production_lot_items`, origens sem célula atual chamavam `can_access_production_lot` individualmente. Cada chamada repetia a verificação completa de lote, células, rotas e leituras.

A política agora consulta uma vez por instrução o conjunto `current_profile_readable_lot_ids()` para contas com `can_view_order_consultation()`. As origens de um lote já autorizado podem fornecer seus dados de identificação mesmo quando sua célula é vazia ou diferente da célula atual do operador.

A mudança é exclusivamente de SELECT. A política restritiva de setor continua a intersectar o resultado; as políticas de INSERT, UPDATE e DELETE permanecem iguais. Contas sem permissão de consulta mantêm a expressão anterior. Não há promoção de papel, alteração de senha, acesso global adicional ou mudança no cadastro da conta.

## Validação

- Reproduzido o timeout de 8 segundos da consulta correlacionada antiga no papel `authenticated`, com a identidade real do perfil de embalagem e o cabeçalho do setor LSM.
- Antes de aplicar, uma transação revertida comprovou a correção: página de 500 peças em 466 ms.
- Comparação integral das peças e códigos de origem com os registros completos: lote 15855, 2.676 peças; lote 15587, 2.115 peças; hashes idênticos.
- Após aplicar, leitura das 2.676 peças do lote 15855 com origem PCP em 919 ms de execução SQL. Este tempo mede o banco, sem incluir navegador ou rede.
- A tentativa de selecionar CS com essa identidade continuou recusada com `WORKSPACE_ACCESS_DENIED`.
- Os dez testes em Postgres isolado cobrem a leitura de origem, a ausência de chamadas escalares, lotes não autorizados, setor distinto, contas sem consulta, conta inativa, identidade ausente, administrador, acesso anônimo e escrita.
- Hash das demais políticas de produção idêntico antes e depois. A lista de avisos do assessor de segurança também permaneceu igual.

Executar a regressão isolada:

```sh
node tests/order-consultation/item-source-access-database.mjs supabase/migrations/20261016212243_consultation_item_source_read_performance.sql
```

A mesma regressão está incluída em `src/lib/orderConsultation.test.js`.

## Publicação e reversão

Correção aplicada diretamente ao Supabase usado por leoflow.net. O frontend existente passa a usar a política corrigida, sem troca de arquivos estáticos ou necessidade de nova autenticação. Confirmados domínio Cloudflare, Worker `ac-prod2` e frontend `973e0dc822d06dc9a50c4303279fac934dd620e3` durante a validação. Nenhuma configuração Cloudflare precisou ser modificada.

A validação operacional foi feita no banco com o papel e o escopo do usuário; não houve login de navegador nessa conta.

Reversão disponível em `supabase/rollbacks/20261016212243_consultation_item_source_read_performance.sql`.
