# Ordem das provas do Copilot na publicação

O primeiro merge da atualização visual, `7e78237f30a1f32316632bc0edf91b52761b4fb7`, expôs uma dependência circular: o workflow prévio de CSP exigia `build-info.json` do próprio SHA já publicado, enquanto o deploy Cloudflare exigia a conclusão bem-sucedida desse workflow.

Evidência: run `41386665273`, job `125088900323`. Os testes de Node, autenticação/privacidade/interface, build e CSP compilado passaram. O último passo `--published` aguardou cinco minutos e falhou porque o domínio ainda servia a versão anterior. O build Cloudflare `da9423cd-a832-456b-9915-9e2b4175dd4e` bloqueou o deploy pelos gates pendentes. Não houve falha de CSP compilado nem alteração de autenticação.

## Encadeamento corrigido

1. `copilot-connectivity-ci.yml` mantém todos os testes prévios e o CSP real do HTML compilado. O gate continua exigindo sucesso do workflow inteiro do SHA de `push`/`workflow_dispatch`; o avaliador de release não recebe exceções.
2. A mesma prova `copilot-csp-browser.mjs --published` passa a rodar em `copilot-published-ci.yml`, após o workflow oficial Deploy concluir com sucesso para `push`, em `main`, no mesmo repositório.
3. O job faz checkout do `head_sha` do Deploy de origem e verifica sua igualdade com o SHA esperado. O script usa explicitamente esse SHA; o SHA padrão de um evento `workflow_run` não é usado como identidade implícita do artefato. O ID/SHA do Deploy são registrados no nome/recibo do job.
4. A prova publicada continua exigindo o mesmo SHA em `build-info.json`, CSP permitindo somente a origem autorizada, revisão da API e resposta HTTP 401 sem sessão. Nenhum token de usuário é utilizado e a autenticação permanece obrigatória.
5. A entrega final exige sucesso real da prova posterior e confirmação independente de que `main`, build Cloudflare, domínio e SHA esperado correspondem. Uma execução de versão anterior ou job pulado não comprova a entrega atual.

Essa mudança corrige a ordem da verificação; não modifica o código do produto, as políticas CSP, RLS, planos, credenciais nem contratos de produção. Os testes de regressão cobrem o encadeamento, a identidade do release e a permanência do gate prévio.

## Validação local

- 79/79 verificações Node aprovadas, incluindo o encadeamento e a permanência do gate do workflow inteiro.
- Build aprovado; CSP do HTML compilado aprovado em três origens interceptadas (GitHub Pages, Worker e domínio de produção), sem tráfego operacional real.
- ESLint dos scripts, parsing dos dois workflows YAML, varredura mascarada de segredos e `git diff --check` aprovados.
- Comparação sem diferenças de `src/`, `worker/`, `index.html`, `wrangler.jsonc` e avaliador de gates contra o merge visual `7e78237`.
- Revisão independente confirmou condições do evento, identidade do checkout/SHA e preservação da resposta 401 sem sessão. A prova posterior no site real continua pendente da publicação e deve passar antes de declarar conclusão.
