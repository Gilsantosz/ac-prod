# Reverter os indicadores completos de reposição

A função `public.get_replacement_kpis_v1()` foi adicionada pela migração
`20261020153857_replacement_complete_kpis.sql`. Ela consulta os registros sob as
permissões de leitura do usuário e não altera registros nem sua retenção.

Se for necessário reverter, publique e confirme primeiro a versão anterior do
frontend que não chama essa função. Removê-la antes causará erro na atualização
dos indicadores da versão nova, embora a fila e o histórico continuem legíveis.

Após confirmar a versão anterior servida, a reversão do banco limita-se a:

```sql
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';
DROP FUNCTION public.get_replacement_kpis_v1();
NOTIFY pgrst, 'reload schema';
COMMIT;
```

Não apagar dados de reposição, peças ou lotes. Esta reversão não exige recuperar
dados, pois a migração adicionou apenas a função e sua permissão de execução.
