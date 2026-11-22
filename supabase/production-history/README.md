# Histórico de produção

Registro do que está **de fato aplicado** no banco de produção (`ac-prod`), exportado de
`supabase_migrations.schema_migrations.statements` em 22/11/2026.

- `manifest.json`: as 472 migrations registradas em produção e, para cada uma, o arquivo
  correspondente em `supabase/migrations` (`same_version`), um arquivo com o mesmo nome e
  outra versão (`repo_file_has_other_version`) ou o arquivo exportado aqui (`missing_from_repo`).
- `<versão>_<nome>.sql`: as 64 migrations aplicadas em produção que não tinham arquivo no
  repositório, com o SQL exatamente como foi executado. **Não reaplicar**: são histórico.
- `repo_files_without_production_record`: arquivos do repositório sem registro em produção
  (os legados `000`–`058` e versões que foram aplicadas em pacote com outro nome).

## Regra daqui em diante

1. Toda mudança de schema nasce como arquivo em `supabase/migrations/` e é aplicada a partir
   dele (Supabase CLI ou `apply_migration`).
2. Se a ferramenta registrar outra versão, renomeie o arquivo para a versão registrada no mesmo
   commit, e faça o mesmo com o rollback em `supabase/rollbacks/`. As migrations de 22/11/2026
   seguem essa regra.
3. Antes de publicar, rode `scripts/db/check-migration-drift.sh` com uma conexão somente leitura.
   Ele falha se houver migration aplicada sem arquivo ou arquivo novo não aplicado.

Para recriar um ambiente fiel à produção, a base correta é um dump de schema da produção
(`docs/runbooks/database-backup-restore.md`), não a reexecução dos arquivos desde `000`.
