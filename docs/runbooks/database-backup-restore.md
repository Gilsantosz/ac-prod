# Backup e restauração do banco (ac-prod)

## Camadas de backup

| Camada | Onde fica | Quem garante | Como conferir |
|---|---|---|---|
| Backup automático do Supabase (diário; PITR se o add-on estiver ativo) | Infraestrutura do Supabase | Supabase | Painel > Database > Backups |
| Backup lógico diário criptografado | Artefato do GitHub (14 dias), fora do Supabase | `.github/workflows/db-backup-restore.yml` | Aba Actions, job "Backup do banco com teste de restauração" |
| Exportações de produção do app (`productive-backups`, Drive) | Storage do próprio projeto | App | **Não** restauram o banco: são relatórios/arquivos |

O backup lógico só roda depois que os segredos `SUPABASE_DB_URL` (Session pooler, porta 5432)
e `DB_BACKUP_PASSPHRASE` forem cadastrados no GitHub. Sem eles, o workflow avisa e não falha.

## Teste de restauração (automático)

A cada execução o workflow:

1. conta as linhas de 14 tabelas críticas na produção (`scripts/db/backup-row-counts.sql`);
2. gera `roles.sql`, `schema.sql` e `data.sql` com `supabase db dump`;
3. sobe uma stack Supabase local no runner e restaura os três arquivos numa única transação;
4. falha se alguma tabela restaurada tiver menos linhas que a origem;
5. só então criptografa (AES-256, gpg simétrico) e publica o artefato.

Um backup que não restaura não é publicado.

## Restaurar de verdade

### Recuperar um momento (erro humano, dado apagado)

Use o PITR ou o backup diário do Supabase no painel. Prefira restaurar num **projeto novo** e
copiar só o que se perdeu, em vez de sobrescrever a produção.

### Recriar o banco a partir do artefato do GitHub

```bash
gpg --decrypt acprod-db-AAAAMMDDTHHMMZ.tgz.gpg > backup.tgz && tar -xzf backup.tgz
psql "$NOVO_DB_URL" --single-transaction -v ON_ERROR_STOP=1 \
  -f roles.sql -f schema.sql -c 'SET session_replication_role = replica' -f data.sql
```

Depois: reconfigure os segredos do Vault (URLs e segredos dos workers, Drive, WhatsApp), os jobs
do `pg_cron` e as Edge Functions. Eles não saem no dump de dados. Por fim, rode
`scripts/db/check-migration-drift.sh` contra o banco novo.

## Ainda a fazer no painel do Supabase (não há API para isso nesta sessão)

- Confirmar o plano e se o PITR está ativo (recomendado: PITR de 7 dias para um MES em produção).
- Ativar Network Restrictions, liberando só os IPs que conectam direto ao Postgres (serviço MES e
  administração). O app e as Edge Functions usam a API e não são afetados.
- Exigir SSL nas conexões diretas.
