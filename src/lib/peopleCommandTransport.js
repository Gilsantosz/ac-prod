export const PEOPLE_COMMAND_TIMEOUT_MS = 20000;

// A timed-out write may already have committed. The caller retains its request
// ID and must retry the identical command to recover the canonical receipt.
export async function peopleCommandRequest(client, name, params) {
  const controller = new AbortController();
  let timer;
  try {
    const query = client.rpc(name, params);
    return await Promise.race([
      query.abortSignal ? query.abortSignal(controller.signal) : query,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Não foi possível confirmar o salvamento em 20 segundos. Seus dados foram mantidos. Tente salvar novamente para conferir o mesmo envio, sem duplicar o cadastro.'));
        }, PEOPLE_COMMAND_TIMEOUT_MS);
      }),
    ]);
  } finally { clearTimeout(timer); }
}
