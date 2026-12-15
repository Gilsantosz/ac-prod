#!/usr/bin/env python3
"""Monta o SQL que iguala o banco de TESTE à estrutura da produção (docs/runbooks/ambiente-de-teste.md).

Uso: montar-carga.py <estrutura.sql> <config.sql> <extras.sql> <AAAAMMDD> > carga.sql
Nada é apagado: os esquemas atuais do teste são renomeados para capacity_archive_*_<data>.
O resultado roda numa transação só (psql --single-transaction) e falha inteiro se algo não bater.
"""
import re
import sys

TEST_HOST = 'smnsihksrhzbkhcbdjfu.supabase.co'
PRODUCTION_HOSTS = ('srv2241651.hstgr.cloud', 'uozuzdfvnufsjsonswag.supabase.co')
WHATSAPP_GATEWAY = 'leoflow-whatsapp-pilot.gilsantos-pereira.workers.dev'
APP_SCHEMAS = ('public', 'private', 'sector_workspace')
ACTOR_COLUMNS = ('created_by', 'updated_by', 'enforced_by')
POST_DATA = re.compile(r'^-- Name: .*; Type: (?:CONSTRAINT|INDEX|TRIGGER|FK CONSTRAINT|POLICY|ROW SECURITY);', re.M)


def structure_sections(sql):
    sql = re.sub(r'^\\(?:un)?restrict .*\n', '', sql, flags=re.M)
    sql = re.sub(r'^CREATE EXTENSION .*;\n', '', sql, flags=re.M)
    sql = re.sub(r"^COMMENT ON EXTENSION .*;\n", '', sql, flags=re.M)
    sql = re.sub(r'^(?:CREATE SCHEMA public|COMMENT ON SCHEMA public .*);\n', '', sql, flags=re.M)
    # Privilégios de objetos das extensões e do supabase_admin são da plataforma, não do app.
    sql = re.sub(r'^(?:GRANT|REVOKE) .* ON (?:FUNCTION|PROCEDURE|TABLE|SEQUENCE) (?:extensions|pgmq|vault|cron|net|pg_catalog)\..*;\n', '', sql, flags=re.M)
    sql = re.sub(r'^(?:GRANT|REVOKE) .* ON SCHEMA (?!(?:public|private|sector_workspace) ).*;\n', '', sql, flags=re.M)
    sql = re.sub(r'^ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin .*;\n', '', sql, flags=re.M)
    sql = re.sub(r'^CREATE EVENT TRIGGER .*?;\n', '', sql, flags=re.M | re.S)
    cut = POST_DATA.search(sql)
    if not cut:
        raise SystemExit('Seção de restrições não encontrada na estrutura.')
    return sql[:cut.start()], sql[cut.start():]


def config_without_actors(sql):
    """Remove quem criou/alterou cada cadastro: esses usuários só existem na produção."""
    out, columns = [], None
    for line in re.sub(r'^\\(?:un)?restrict .*\n', '', sql, flags=re.M).splitlines():
        copy = re.match(r'COPY [\w."]+ \((.*)\) FROM stdin;', line)
        if copy:
            columns = [name.strip().strip('"') for name in copy.group(1).split(',')]
        elif line == '\\.':
            columns = None
        elif columns:
            values = line.split('\t')
            line = '\t'.join('\\N' if name in ACTOR_COLUMNS else value for name, value in zip(columns, values))
        out.append(line)
    return '\n'.join(out) + '\n'


def to_test(sql):
    for host in PRODUCTION_HOSTS:
        sql = sql.replace(host, TEST_HOST)
    return sql.replace(WHATSAPP_GATEWAY, 'whatsapp-desligado-no-teste.invalid')


def main():
    structure, config, extras = (open(path, encoding='utf-8').read() for path in sys.argv[1:4])
    stamp = sys.argv[4]
    if not re.fullmatch(r'\d{8}', stamp):
        raise SystemExit('Informe a data como AAAAMMDD.')
    before, after = structure_sections(to_test(structure))
    print("SET statement_timeout = 0; SET lock_timeout = '30s'; SET client_min_messages = warning;")
    print('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;')
    print('SELECT cron.unschedule(jobid) FROM cron.job;')
    print("""DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT schemaname, tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' LOOP
    EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE %I.%I', r.schemaname, r.tablename);
  END LOOP;
  FOR r IN SELECT schemaname, tablename, policyname FROM pg_policies WHERE schemaname IN ('storage', 'realtime') LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
  END LOOP;
END $$;
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP TRIGGER IF EXISTS tr_auto_confirm_user_email ON auth.users;""")
    for schema in APP_SCHEMAS:
        archive = f'capacity_archive_{schema}_{stamp}'
        print(f'ALTER SCHEMA {schema} RENAME TO {archive}; REVOKE ALL ON SCHEMA {archive} FROM PUBLIC, anon, authenticated;')
    print('CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;')
    print(before)
    print(to_test(config_without_actors(config)))
    print(after)
    print("SET search_path = public, auth, extensions;")
    print('CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();')
    print('CREATE TRIGGER tr_auto_confirm_user_email BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.auto_confirm_user_email();')
    print(to_test(extras))
    print("NOTIFY pgrst, 'reload schema';")


main()
