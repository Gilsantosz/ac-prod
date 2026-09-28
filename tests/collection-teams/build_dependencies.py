"""Materialize pinned login/context contracts in the disposable SQL fixture."""
from pathlib import Path
import re

sources = {
    'supabase/migrations/20260810031012_replacement_station_transactional_v2.sql': [
        'operator_login_v2', 'set_operator_session_context', 'logout_operator_session', 'heartbeat_operator_session',
    ],
    'supabase/migrations/20260831230439_optimize_operator_shift_window_v8_9_1.sql': ['resolve_operator_shift_window'],
}
for file, names in sources.items():
    text = Path(file).read_text()
    for name in names:
        match = re.search(r'create or replace function public\.' + name + r'\([\s\S]*?\n\$\$;', text, re.I)
        if not match:
            raise RuntimeError(f'Missing pinned fixture dependency: {name}')
        print(match.group())
