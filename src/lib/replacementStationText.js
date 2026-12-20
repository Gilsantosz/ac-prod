// Textos do Posto de Reposição. As mensagens vêm do banco (collect_replacement_stage_v2) sem
// acentuação; aqui elas são acentuadas na exibição, sem mudar a regra nem o código de motivo.
const ACCENTS = [
  [/\bAutenticacao\b/g, 'Autenticação'], [/\bCodigo\b/g, 'Código'], [/\bcodigo\b/g, 'código'], [/\bnao\b/g, 'não'],
  [/\bSessao\b/g, 'Sessão'], [/\bsessao\b/g, 'sessão'], [/\bCelula\b/g, 'Célula'], [/\bcelula\b/g, 'célula'],
  [/\bMaquina\b/g, 'Máquina'], [/\bmaquina\b/g, 'máquina'], [/\bReposicao\b/g, 'Reposição'], [/\breposicao\b/g, 'reposição'],
  [/\bautorizacao\b/g, 'autorização'], [/\bPeca\b/g, 'Peça'], [/\bpeca\b/g, 'peça'], [/\bja\b/g, 'já'],
  [/\bconcluida\b/g, 'concluída'], [/\bconcluidas\b/g, 'concluídas'], [/\bgestao\b/g, 'gestão'], [/\binvalida\b/g, 'inválida'],
  [/\bvinculo\b/g, 'vínculo'], [/\bproducao\b/g, 'produção'], [/\bobrigatorias\b/g, 'obrigatórias'],
  [/\bobrigatoria e\b/g, 'obrigatória é'], [/\bproxima\b/g, 'próxima'], [/\bdisponivel\b/g, 'disponível'],
];

export function stationText(message) {
  return ACCENTS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), String(message ?? ''));
}

// Falhas de servidor ou de rede: a leitura já está na fila do aparelho e será reenviada.
const TRANSIENT_FAILURE = /statement timeout|canceling statement|deadlock|could not serialize|lock timeout|failed to fetch|networkerror|network request failed|load failed|fetch failed|timed? ?out|gateway|\b50[0234]\b/i;
export const STATION_RETRY_MESSAGE = 'O servidor demorou para responder. A leitura ficou guardada neste aparelho e será reenviada sozinha.';

export function stationFailureMessage(error) {
  const raw = String(error?.message || '');
  if (!raw) return 'Falha ao sincronizar. A leitura continua na fila deste aparelho.';
  return TRANSIENT_FAILURE.test(raw) ? STATION_RETRY_MESSAGE : stationText(raw);
}
