# Ordem de ACL dos novos RPCs públicos

Produção foi consultada somente por leitura em 15/10/2026 às 01:26:44 UTC.
Seu default de funções no schema `public` já inclui `service_role`. Os comandos
canônicos de criação, `REVOKE` e `GRANT` produzem a ACL ordenada
`[postgres, service_role, authenticated]` para os novos RPCs públicos de status
e detalhes. Os literais de instalação anteriores esperavam a ordem
`[postgres, authenticated, service_role]`. Os privilégios são idênticos.

A etapa 17 falhou na guarda final e foi revertida integralmente: os três novos
helpers e o contrato não existiam após o erro, e o histórico permanecia na
etapa 16. Não houve owner grant option adicional. A evidência sanitizada está
em `default-function-acl-evidence.json`.

Esta revisão altera somente sete folhas `.acl` de envelopes JSON esperados em
seis arquivos de aplicação/rollback das etapas **17, 18 e 21**. Na etapa 18,
o envelope de status esperado também acompanha a ordem efetivamente criada
pela 17. Não altera os literais de autorização nem políticas, corpos, hashes,
queries, instruções `REVOKE`/`GRANT`, privilégios ou guardas. O manifesto contém
o SHA da fonte anterior e de cada novo artefato. As fontes canônicas e a
primeira versão de publicação permanecem intactas.

Executar antes de aplicar:

```sh
python3 supabase/releases/2026-10-15-production/default-function-acl-v2/verify_and_build.py
python3 supabase/releases/2026-10-15-production/default-function-acl-v2/verify_and_build.test.py
```

O verificador exige derivação determinística, a mesma ordem de privilégios
capturada, igualdade de todos os bytes fora dos literais esperados e nenhuma
mudança nas primeiras 16 entradas. `sequence-22-v2.json` preserva a sequência
original e substitui somente os caminhos/hashes desses três pares; retomar na
ordem 17. Não reaplicar as etapas 1–16.

Em PGlite, o default real de produção reproduziu o erro original da etapa 17.
Uma cópia diagnóstica local, sempre revertida, mostrou a ordem efetiva das
ACLs e confirmou o contrato válido antes da última comparação. Os artefatos
revisados passaram a fixture completa de status/detalhes: 825 verificações,
705 comparações de comportamento, aplicação, reaplicação, drift, rollback,
roles, headers, ACLs, RLS e fallback. A revisão independente PG17.5 também
confirmou os dois cenários de default PUBLIC e a preservação de ACL em
`CREATE OR REPLACE` dos RPCs existentes/core privado nas etapas 20 e 22.

Nenhum DDL remoto foi executado para desenvolver ou testar esta revisão.
