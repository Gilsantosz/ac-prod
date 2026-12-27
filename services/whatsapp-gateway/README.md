# WhatsApp próprio do LeoFlow

Conexão mantida por um Worker e um Durable Object SQLite na conta Cloudflare existente. Usa `@oxidezap/baileyrs/host` com motor Rust/WASM, sem assinatura de API intermediária e sem acrescentar propaganda ao texto enviado.

O painel **Relatórios → WhatsApp** permite consultar a conexão, conferir o relatório e confirmar o envio. Contatos, grupos internos, produção e permissões continuam no Supabase do LeoFlow. Cada membro de um grupo interno recebe uma mensagem individual com seu recorte autorizado. Agendamentos autorizados no Supabase usam uma entrada interna separada e a mesma fila persistente.

## Arquitetura

- `src/storage.ts`: persistência binária do protocolo, enumeração completa e transações atômicas de chaves e tokens.
- `src/client-revision.ts`: revisão do cliente WhatsApp Web anunciada na conexão, lida do `sw.js` público a cada abertura. O WhatsApp recusa revisões antigas com 405 "Client outdated" e não gera QR Code (foi o que derrubou a conexão em 28/11/2026, com a revisão fixa 1043857760). Se a consulta falhar, usa a revisão conferida em código.
- `src/session.ts`: conexão, recuperação por alarme, pausa persistente e processamento da fila. O remetente fica restrito ao telefone autorizado no segredo `PILOT_PHONE`.
- `src/reports.ts`: autentica o JWT original no Supabase e reutiliza `telegram-reports` para conferir setor, permissões, destinatário e conteúdo. Não aceita texto nem telefone livres do navegador e não armazena chave `service_role`.
- `src/report-outbox.ts`: prévias e tentativas identificadas por UUID, isoladas por usuário e setor. Persiste a tentativa antes da operação externa.
- `src/scheduled-reports.ts`: autentica o agendador com segredo dedicado e revalida a autorização e o snapshot congelado antes de cada envio agendado.
- `src/index.ts`: rotas de relatórios e diagnóstico administrativo com autenticações separadas.
- `scripts/pilot-panel.mjs`: console local de pareamento em português. O computador só administra; a conexão reside na Cloudflare.

Sessão e fila ficam no SQLite privado do Durable Object, junto ao processo da conexão. A base de contatos não é copiada. Cada registro da fila contém nome, telefone, texto e seleção necessários ao envio. Registros com mais de 90 dias são removidos durante consultas, preparação e processamento. O histórico mostra as últimas 30 operações do usuário no setor, sem texto e apenas com o final do telefone. Não há leitura de histórico de conversas nem respostas automáticas.

## Configuração

Use Node.js 24 e as versões do `package-lock.json`:

```sh
npm ci --ignore-scripts
npm run types
npm run typecheck
npm test
npm run test:runtime
npm run build
```

O serviço tem configuração Wrangler própria. Publicar este diretório não substitui o Worker `ac-prod2` do site. Os nomes `leoflow-whatsapp-pilot` e `leoflow-self-test-v1` foram preservados para manter a sessão pareada; não limitam o módulo aos testes.

Segredos exigidos:

- `ADMIN_TOKEN`: segredo aleatório com pelo menos 32 caracteres, exclusivamente no servidor.
- `PILOT_PHONE`: remetente autorizado, somente dígitos internacionais.
- `WHATSAPP_SCHEDULE_SECRET`: segredo independente com pelo menos 32 caracteres, compartilhado apenas com a função Supabase `whatsapp-report-schedules`. Sem ele o envio manual continua funcionando; a entrada de agendamento recusa chamadas.

Use um arquivo temporário privado com `wrangler secret bulk CAMINHO_DO_ARQUIVO`. Não coloque o token em URL, argumento de linha de comando, frontend ou controle de versão. Remova o arquivo após guardar a credencial no cofre e publicar os segredos.

```sh
npm run deploy
```

O frontend usa o JWT da sessão ativa, a chave pública do Supabase e o cabeçalho `acprod-workspace/1/UUID`. O gateway está vinculado à produção `https://srv2241651.hstgr.cloud` (Supabase self-hosted desde 05/12/2026; antes, projeto `uozuzdfvnufsjsonswag`); o cliente recusa chamadas a partir do projeto de teste. A CSP permite a origem concreta do gateway. O frontend segue os gates de release existentes no repositório.

## API de relatórios

As rotas `/reports/*` aceitam `POST` JSON e retornam `Cache-Control: no-store`. Exigem `Authorization`, `apikey` e `x-client-info`; CORS permite somente as origens cadastradas. Todos os pedidos validam sessão e acesso ao setor no backend existente.

| Rota | Resultado |
| --- | --- |
| `/reports/state` | Estado, final do remetente e histórico do usuário no setor; QR somente para administrador |
| `/reports/connect` | Administrador inicia pareamento ou recuperação |
| `/reports/pause` | Administrador pausa a conexão preservando a sessão |
| `/reports/prepare` | Gera prévia autorizada válida por 15 minutos; sem produção positiva não cria envio |
| `/reports/send` | Exige ID da prévia e `confirmed: true`; revalida destinatário e conteúdo antes de enfileirar |

O backend verifica telefone cadastrado e recebimento habilitado. Mudanças no telefone, nas permissões ou no relatório exigem nova prévia. Um identificador não pode ser reutilizado para outro conteúdo, usuário ou setor. Trocar de setor invalida respostas em andamento e remonta os controles da interface.

`prepare` aceita `reportType: "daily_production"` (Resumo diário de produção) ou `"production_goals"` (Produção e metas por célula). O tipo ausente conserva o resumo diário anterior. A seleção validada participa da identidade da prévia e da revalidação antes do envio. O servidor rejeita outros tipos; o navegador não escolhe um catálogo arbitrário nem fornece o texto.

Produção e metas retorna também `previewSummary`, com `rows` por célula/unidade e `totalsByUnit`. Somente quantidades positivas do recorte autorizado entram na tabela. Metas ou atingimentos indisponíveis são `null`, e unidades diferentes não formam um total geral. O resumo visual é congelado junto ao texto e não aparece no histórico resumido. Repetir o ID nunca substitui a prévia congelada por métricas novas. Publicar essa modalidade exige atualizar primeiro a função Supabase `telegram-reports`; um backend anterior é recusado para esse tipo, em vez de enviar silenciosamente o resumo diário.

O limite operacional inicial é de **500 relatórios por 24 horas**, compartilhado pelo remetente. Há até 100 prévias válidas por usuário e 50 contatos por distribuição na interface. A fila espaça envios e limita cada execução; isso controla trabalho, sem garantir aceitação ou capacidade do WhatsApp.

A prévia deve ser confirmada em até 15 minutos. Após a confirmação, o envio ganha um prazo separado de **60 minutos na fila**, contado da aceitação; confirmar novamente o mesmo ID não renova esse prazo. Se a tentativa não começar nessa janela, o histórico mostra “Prazo expirado”, sem enviar o relatório antigo.

`sent` significa que a biblioteca aceitou o envio, **não que houve confirmação de entrega no celular**. Falha, timeout ou reinício durante uma tentativa resultam em `unknown`, sem repetição automática. Uma confirmação tardia pode atualizar `unknown` para `sent`. Repetir o mesmo ID consulta o resultado registrado, inclusive após pausa ou reinício.

## Entrada interna de agendamentos

`POST /internal/scheduled-report` exige `x-whatsapp-secret`, JSON de até 128 KiB e nenhuma origem de navegador. Não usa JWT de usuário e não oferece CORS. `action: "enqueue"` recebe `runId` UUIDv4, `actor`, `sector`, `name`, `phone`, `text`, `selection`, `previewSummary` opcional e `scheduleId`, `scheduledFor`, `snapshotHash`. A seleção inclui data dinâmica já resolvida, células, turnos, destinatário e tipo. Todos os campos ficam congelados na identidade; repetir a ocorrência só consulta o registro existente. O limite diário de 500 é compartilhado com os envios manuais.

`action: "status"` recebe somente `runId`, `actor` e `sector`. As respostas internas expõem `id`, `state` e eventual código de erro seguro, sem texto, nome ou telefone. Estados possíveis: `queued`, `sending`, `sent`, `unknown`, `expired` e `blocked`. Uma sessão pausada permanece pausada; a fila expira após 60 minutos se não puder enviar.

Imediatamente antes do transporte, o gateway chama `whatsapp-report-schedules` com `{action:"authorize_run",runId}` e o mesmo segredo dedicado. A resposta deve conter `success:true`, `authorized:true`, `runId`, `draft` e `snapshotHash`. O hash SHA256 produzido pelo JSONB do Postgres é tratado como opaco; compara-se sua igualdade e a igualdade estrutural de todo o draft. Redirecionamentos são recusados. Pausa/revogação ou alteração de snapshot bloqueiam a ocorrência. Indisponibilidade ou timeout de autorização permite até três tentativas, com espera de 30 e 60 segundos; nenhum envio WhatsApp foi iniciado nessa fase.

Uma evicção durante a autorização pode repetir somente a autorização. O estado `sending` é persistido antes de chamar o WhatsApp; a partir daí uma interrupção é `unknown` e nunca provoca reenvio automático. Os logs registram apenas eventos e códigos, sem payload ou segredo.

## Diagnóstico administrativo

As rotas abaixo exigem `ADMIN_TOKEN` em `Authorization: Bearer ...`; esse token não é usado pelo painel do LeoFlow.

| Rota | Método | Resultado |
| --- | --- | --- |
| `/status` | GET | Estado, QR temporário, telefone mascarado e testes recentes |
| `/connect` | POST | Pareamento ou recuperação da sessão salva |
| `/pause` | POST | Encerra conexão e alarmes, preservando credenciais |
| `/restart` | POST | Reinicia o runtime conectado preservando SQLite; pode retornar 503 por interromper a própria chamada |
| `/test-self` | POST | Texto fixo para o próprio número autorizado |
| `/test-reconnect` | POST | Texto fixo de recuperação para o próprio número |

Testes exigem UUID v4 no cabeçalho `Idempotency-Key` e permitem dez tentativas em 24 horas, separadamente dos relatórios. `/restart` recusa um envio em andamento.

No macOS, o console local lê a credencial JSON nas Chaves com serviço `LeoFlow/WhatsAppCloudflare/2026-11-16` e conta `WhatsApp-final-5386`. Alternativamente, `LEOFLOW_WHATSAPP_SECRET_FILE` indica um arquivo privado fora do repositório. Defina `LEOFLOW_WHATSAPP_URL` com a URL HTTPS publicada e execute `node scripts/pilot-panel.mjs`.

O console recusa hosts e origens diferentes de `http://127.0.0.1:11886`, exige cabeçalho próprio nas operações e mantém o segredo fora do navegador. QR Codes não são gravados em disco ou logs.

## Recuperação e consumo

O Rust gerencia interrupções transitórias sem abrir um segundo socket. Fechamentos terminais têm espera progressiva; logout, versão rejeitada ou erro de configuração suspendem tentativas. Restrições temporárias respeitam a expiração informada. Uma conta diferente do remetente autorizado é desconectada.

Um alarme persistente verifica a sessão a cada cinco minutos. Uma nova instância que recupera sessão ativa antecipa o próximo alarme para até três segundos. Com relatórios na fila, o próximo processamento ocorre em cerca de cinco segundos. A pausa desliga alarmes. O WebSocket de saída pode manter o objeto ativo e consumir franquia de duração; não é uma conexão hibernável.

O pacote comprimido cabe no limite de código de 3 MiB verificado para o plano gratuito. O custo efetivo depende do plano, da franquia compartilhada e do consumo da conta. O módulo não altera assinaturas nem ativa planos pagos. Não há promessa de franquia ilimitada ou imunidade a bloqueios; esta conexão não é a API oficial da Meta.

A versão de protocolo `2.3000.1043857760` foi validada na conexão real. Se deixar de ser aceita, o serviço interrompe a recuperação e requer atualização e validação. As flags `no_nodejs_compat` e `no_nodejs_compat_v2` mantêm o WASM estático sem o carregador opcional Node.

## Validação e limites das evidências

- Em 16/11/2026, o titular pareou o número autorizado e confirmou no próprio celular o primeiro teste **sem propaganda**.
- Um reinício forçado do Durable Object preservou SQLite; o alarme recuperou a conexão sem novo QR. O titular confirmou o segundo teste **sem propaganda**. Não foram enviados testes a terceiros.
- Workerd/Vitest verifica persistência, transações, autenticação, autorização de destinatários, isolamento entre usuários/setores, concorrência, idempotência, expiração, pausa e recuperação. A admissão de 101 e 500 itens usa dados sintéticos; não constitui teste real de volume no WhatsApp.
- `test:runtime` carrega o WASM real e verifica a hidratação de uma identidade sintética após reiniciar Workerd. Complementa, mas não substitui, os testes físicos acima.
- Testes da interface verificam prévia, confirmação explícita, distribuição individual, recortes por destinatário e compartilhamento manual com conexão pausada. O recebimento de relatórios por outros contatos não foi testado fisicamente.

Referências: [Baileyrs](https://github.com/oxidezap/baileyrs), [preços de Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [compatibilidade Node padrão](https://developers.cloudflare.com/changelog/post/2026-08-04-nodejs-compat-default/). Atualizar a biblioteca 0.3.15 exige conferir novamente o contrato do adaptador atômico.
