#!/usr/bin/env bash
# Compara as migrations registradas no banco com os arquivos do repositório.
#
#   DATABASE_URL='postgresql://...' scripts/db/check-migration-drift.sh
#
# Só faz SELECT. Sai com código 1 quando existe migration aplicada sem arquivo
# (nem em supabase/migrations nem em supabase/production-history) ou arquivo novo
# (posterior ao último registro do banco) ainda não aplicado.
set -euo pipefail
: "${DATABASE_URL:?Defina DATABASE_URL (de preferência uma conexão somente leitura).}"
cd "$(dirname "$0")/../.."

applied="$(psql "$DATABASE_URL" -XAtq -c "select version || '_' || name from supabase_migrations.schema_migrations order by version")"
latest_applied="$(printf '%s\n' "$applied" | tail -n1 | cut -d_ -f1)"
files="$( (ls supabase/migrations/*.sql supabase/production-history/*.sql 2>/dev/null || true) | xargs -n1 basename | sed 's/\.sql$//' | sort -u)"
names_in_repo="$(printf '%s\n' "$files" | sed -E 's/^[0-9]+_//' | sort -u)"

status=0
missing=""
while IFS= read -r row; do
  [ -z "$row" ] && continue
  version="${row%%_*}"; name="${row#*_}"
  if ! printf '%s\n' "$files" | grep -qx -- "$row" && ! printf '%s\n' "$names_in_repo" | grep -qx -- "$name"; then
    missing+="  $row"$'\n'
  fi
done <<< "$applied"
if [ -n "$missing" ]; then
  echo "Aplicadas no banco sem arquivo no repositório:"; printf '%s' "$missing"; status=1
fi

pending=""
while IFS= read -r file; do
  version="${file%%_*}"
  [[ "$version" =~ ^[0-9]{14}$ ]] || continue
  if [ "$version" \> "$latest_applied" ] && ! printf '%s\n' "$applied" | grep -q "^${version}_"; then
    pending+="  $file"$'\n'
  fi
done <<< "$(ls supabase/migrations/*.sql | xargs -n1 basename | sed 's/\.sql$//')"
if [ -n "$pending" ]; then
  echo "Arquivos novos ainda não aplicados:"; printf '%s' "$pending"; status=1
fi

[ "$status" -eq 0 ] && echo "Sem drift: $(printf '%s\n' "$applied" | grep -c .) migrations registradas, todas com arquivo."
exit "$status"
