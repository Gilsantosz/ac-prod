import { RELEASE_REPOSITORY } from './assert-leoflow-release-gates.mjs';

// Nada vai para leoflow.net sem ter passado pelo ambiente de teste. O commit da
// main precisa vir de um PR que (1) foi publicado em teste.leoflow.net no seu
// último commit e (2) recebeu a etiqueta de validação depois disso. Novo commit
// no PR derruba a etiqueta (.github/workflows/validacao-teste.yml).
export const VALIDATION_LABEL = 'validado-no-teste';
export const TEST_PUBLISH_WORKFLOW = '.github/workflows/publicar-teste.yml';
const shaPattern = /^[a-f0-9]{40}$/;

export function selectReleasePull(pulls, sha) {
  const merged = pulls.filter(pull => pull.merged_at && pull.base?.ref === 'main' && pull.merge_commit_sha === sha);
  if (merged.length !== 1) throw new Error('O commit da main não corresponde a um único PR mesclado; publicação bloqueada.');
  return merged[0];
}

export function evaluateTestValidation(pull, runs) {
  const head = pull.head?.sha;
  if (!shaPattern.test(head || '')) throw new Error('PR sem commit final identificável; publicação bloqueada.');
  if (!(pull.labels || []).some(label => label.name === VALIDATION_LABEL)) {
    throw new Error(`O PR ${pull.number} não tem a etiqueta "${VALIDATION_LABEL}"; publicação bloqueada.`);
  }
  const published = runs.find(run => run.path === TEST_PUBLISH_WORKFLOW && run.head_sha === head
    && run.event === 'pull_request' && run.status === 'completed' && run.conclusion === 'success');
  if (!published) throw new Error(`O último commit do PR ${pull.number} não foi publicado no ambiente de teste; publicação bloqueada.`);
  return { pull_request: pull.number, head_sha: head, test_run_id: published.id };
}

export async function assertTestValidation({ sha, token, fetcher = fetch }) {
  if (!shaPattern.test(sha || '')) throw new Error('SHA inválido para a validação de teste.');
  if (!token) throw new Error('Credencial do GitHub ausente para conferir a validação de teste.');
  const read = async path => {
    let response;
    try {
      response = await fetcher(`https://api.github.com/repos/${RELEASE_REPOSITORY}/${path}`, {
        redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      });
    } catch { throw new Error('Falha ao consultar a validação de teste; publicação bloqueada.'); }
    if (!response.ok) throw new Error(`Consulta da validação de teste retornou HTTP ${response.status}; publicação bloqueada.`);
    return response.json();
  };
  const pulls = await read(`commits/${sha}/pulls?per_page=100`);
  const { number } = selectReleasePull(Array.isArray(pulls) ? pulls : [], sha);
  const pull = await read(`pulls/${number}`);
  const runs = await read(`actions/runs?head_sha=${pull.head?.sha}&event=pull_request&per_page=100`);
  return evaluateTestValidation(pull, runs.workflow_runs || []);
}
