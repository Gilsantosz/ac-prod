# Navegador integrado ao ensaio de homologação

`scripts/capacity-test/run-staging-browser.mjs` abre a aplicação local com as duas flags novas e a API real de `capacity-test`. O script exige a confirmação literal do projeto, uma chave pública do mesmo projeto e os arquivos privados de contas e de escopo preparados pelo fixture. A produção é recusada antes do login. Credenciais não entram nos argumentos do processo, nos relatórios, no repositório, em traces ou em vídeos.

O fluxo compila os assets e usa `vite preview`, para separar o tempo real do produto dos transforms do servidor de desenvolvimento. O build guarda o SHA, uma impressão dos arquivos de frontend, as flags e o hash da chave pública. `--build-only=true` prepara o artefato antes da carga; repetir o comando com `--reuse-build=true` executa o navegador sem recompilar. A reutilização é recusada se o código, o SHA, as flags ou a chave mudarem. O diretório é restrito a `/private/tmp/leoflow-stage-browser-*` e não aceita links simbólicos.

O cenário usa `reader-101` no setor A e `reader-151` no setor B, separados dos primeiros 100 leitores do gerador. Por isso, requer os manifests ampliados de 209 atores. Os lotes A/B precisam ter sido importados pelo executor canônico e atribuídos às rotas próprias. O navegador faz login pelo formulário real, confere a identidade e sessão autenticadas, abre a consulta, troca páginas e seleciona peças; o backend não é interceptado. O teste permanece ativo pelo período configurado em cada uma das larguras de 1280 e 390 px.

Exemplo, preenchendo os UUIDs dos lotes preparados no ambiente:

```sh
node scripts/capacity-test/run-staging-browser.mjs \
  --confirm=staging:smnsihksrhzbkhcbdjfu \
  --key-file=/private/tmp/leoflow-capacity-test-credentials.json \
  --accounts=/private/tmp/leoflow-capacity-fixture-20261030/accounts-209.private.json \
  --app-manifest=/private/tmp/leoflow-capacity-fixture-20261030/app-manifest-209.json \
  --batch-a=UUID_DO_LOTE_A \
  --batch-b=UUID_DO_LOTE_B \
  --duration-ms=60000 \
  --run-id=IDENTIFICADOR_DO_ENSAIO \
  --load-report=CAMINHO_DO_RELATORIO_DE_CARGA_SIMULTANEA \
  --output=/private/tmp/leoflow-browser-integrated
```

O relatório registra a duração observada, os IDs de conta/sessão/setor/lote, primeira tela, endpoints/status/bytes, tarefas longas, memória e eventual overflow. A interação local é medida do evento DOM ao segundo `requestAnimationFrame`; a chegada do resultado remoto é uma medida distinta. A referência a um relatório de carga precisa corresponder a uma execução que realmente se sobreponha ao intervalo do navegador. Informar um caminho não comprova essa sobreposição.

Os relatórios individuais mantêm `capacity_certified=false`: a aprovação integrada depende também dos 100 leitores independentes, taxa aberta de chegada, produtores PCP/CSV e imagens, integridade, fila, retomada e rodadas de 30 e 60 minutos. O teste sintético interceptado `consultation-paging.spec.js` continua útil para regressão visual reproduzível, com sua limitação identificada no próprio artefato.

Para observar o progresso PCP no DOM durante um corpus pareado, acrescentar `--with-progress=true --progress-manifest=/private/tmp/RODADA/fixture.json --progress-duration-ms=1800000 --progress-width=1280`. O navegador adicional autentica `pcp-4`, abre a tela real de importação e observa somente os jobs permitidos no manifest. `progress-ready.json` indica que a observação está instalada; iniciar a carga depois desse instante. O teste de progresso e as consultas usam dois workers de navegador. A chegada dos arquivos permanece a cargo do harness separado.

`progress-dom.json` contém somente checkpoints de linhas realmente visíveis após dois frames, timestamps de servidor e horários do mesmo host. Não certifica sozinho o prazo de cinco segundos: é necessário correlacionar suas observações com as calibrações limitadas por RTT em `database_clock.calibrations` do relatório simultâneo. Recebimentos ainda sem aceite e polls repetidos não contam como progresso. Ausência de conclusão ou de relógio próximo reprova a correlação. A cobertura dessa tela comprova PCP; a exibição de CSV tem que ser medida separadamente antes de uma aprovação integral.
