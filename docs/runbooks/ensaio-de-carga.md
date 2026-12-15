# Ensaio de carga da fábrica

17 postos (6 cortes, 6 coladeiras, 2 furadeiras, 2 usinagens especiais, marcenaria), 2 colaboradores cada, em navegadores reais, mais 40 usuários navegando. Código em `tests/load/fabrica/`. Recusa a produção como alvo. Senhas, lotes e relatórios ficam em `~/.leoflow/`, fora do repositório, que é público.

## No banco de teste

Serve para achar defeitos, não para medir capacidade: a instância é bem menor que a da produção. Rode **uma coisa por vez**. Em 15/12/2026, importar um lote, gravar consultas e abrir os 17 postos ao mesmo tempo derrubou o banco de teste.

1. `node tests/load/fabrica/cadastro.mjs`: cadastra células, máquinas, colaboradores e usuários com o login do administrador, pelas mesmas chamadas das telas. Pode repetir. `--liberar corte1,bordo2` solta equipe que ficou presa.
2. `node tests/load/fabrica/completar-lotes.mjs` e `importar-lotes.mjs <lote>`: completam e importam os lotes pela tela do PCP, um por vez. `completar-importado.mjs <lote>` põe imagens e cargas num lote que já entrou.
3. `node tests/load/fabrica/gravar-consultas.mjs`: anota as consultas reais de cada página, por perfil.
4. `node tests/load/fabrica/ensaio.mjs --minutos 15 --ciclo 8 --consultas 40 --lotes 90001,90002,90003`: mural ao vivo em http://127.0.0.1:4190; relatório em `~/.leoflow/ensaio-*.json`.

## Na máquina da produção, com uma cópia isolada

Mede se o servidor da Hostinger aguenta. Só entre 22h e 5h, fora dos backups (02:30, 03:10, domingo 04:30, dia 2 às 05:00). `infra/hostinger/ensaio/leoflow-ensaio` cria a cópia em `/opt/leoflow-ensaio`, com rede sem saída para a internet, nenhuma porta publicada e segredos novos. Do banco da produção só lê.

1. `leoflow-ensaio conferir`, depois `preparar`. Para se faltar memória, disco ou se houver backup rodando.
2. `leoflow-ensaio admin`: guarde a saída em arquivo 0600 neste computador e aponte `FABRICA_ADMIN` para ele.
3. Túnel: `ssh -N -L 18000:<ip de "endereco">:8000 leoflow-vps`. Site: comandos no topo de `tests/load/fabrica/servir-copia.mjs`, com a chave pública de `endereco`; abre em http://127.0.0.1:4180.
4. `leoflow-ensaio vigiar` num terminal durante todo o ensaio: mede cópia e produção a cada 5 s e derruba a cópia se a produção demorar mais de 1,5 s ou a memória livre cair abaixo de 1,2 GB por três medidas seguidas.
5. Repita os passos do banco de teste com `FABRICA_ALVO=copia` e `FABRICA_CHAVE_PUBLICA`.
6. `leoflow-ensaio apagar` ao fim, sempre. A cópia tem dados reais de clientes.
