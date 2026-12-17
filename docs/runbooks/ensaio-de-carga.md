# Ensaio de carga da fábrica

17 postos (6 cortes, 6 coladeiras, 2 furadeiras, 2 usinagens especiais, marcenaria), 2 colaboradores cada, em navegadores reais, mais 40 usuários navegando. Código em `tests/load/fabrica/`. Recusa a produção como alvo. Senhas, lotes e relatórios ficam em `~/.leoflow/`, fora do repositório, que é público.

## No banco de teste

Serve para achar defeitos, não para medir capacidade: a instância é bem menor que a da produção. Rode **uma coisa por vez**. Em 15/12/2026, importar um lote, gravar consultas e abrir os 17 postos ao mesmo tempo derrubou o banco de teste.

1. `node tests/load/fabrica/cadastro.mjs`: cadastra células, máquinas, colaboradores e usuários com o login do administrador, pelas mesmas chamadas das telas. Pode repetir. `--liberar corte1,bordo2` solta equipe que ficou presa.
2. `node tests/load/fabrica/completar-lotes.mjs` e `importar-lotes.mjs <lote>`: completam e importam os lotes pela tela do PCP, um por vez. `completar-importado.mjs <lote>` põe imagens e cargas num lote que já entrou.
3. `node tests/load/fabrica/gravar-consultas.mjs`: anota as consultas reais de cada página, por perfil.
4. `node tests/load/fabrica/ensaio.mjs --minutos 15 --ciclo 8 --consultas 40 --lotes 90001,90002,90003`: mural ao vivo em http://127.0.0.1:4190; relatório em `~/.leoflow/ensaio-*.json`.

Para ver cada posto numa janela real do sistema, some `--janelas` (aumentar a janela aumenta a tela; `--gradual` acrescenta um posto por vez). No banco de teste, 4 postos já bastaram para as leituras passarem de 0,7 s para 15 s em 15/12/2026: para ver os 17, use a cópia local.

## Ao vivo neste computador, de dia

Supabase local no Docker, só com estrutura e cadastros da produção (sem pedidos, clientes ou pessoas). Serve para ver os 17 postos e achar defeitos; a velocidade é a deste computador, não a da Hostinger.

1. Pasta `~/.leoflow/ao-vivo/` com `supabase/config.toml` (projeto `leoflow-ao-vivo`, API 18100, banco 18102) e `supabase/functions`. Fixe em `supabase/.temp/postgres-version` **a mesma versão da produção** (`17.6.1.167`): no 17.12, a regra de acesso por setor varre todas as peças a cada leitura mostrada e o histórico da coleta passa de 12 ms para 5 s.
2. Em `sql/`, só leitura na produção: `estrutura.sql`, `config.sql` e `extras.sql` (passos 1 a 3 de [ambiente-de-teste.md](ambiente-de-teste.md)) e `filas.sql` (`pgmq.create` de cada fila de `pgmq.meta`; sem elas toda leitura é recusada).
3. `npx supabase start --workdir ~/.leoflow/ao-vivo`, depois `tests/load/fabrica/montar-local.sh [migrações novas]`.
4. `FABRICA_ALVO=local`, `FABRICA_ADMIN=~/.leoflow/acesso-ao-vivo.txt`, `FABRICA_CHAVE_PUBLICA` (de `publico.env`). Monte o site em `~/.leoflow/site-local` e sirva com `servir-copia.mjs` (http://127.0.0.1:4181).
5. `cadastro.mjs`, `importar-lotes.mjs` e `ensaio.mjs --janelas`, como acima.
6. Ao fim: `npx supabase stop --no-backup --workdir ~/.leoflow/ao-vivo`.

Limites desta cópia: a projeção da coleta não roda (a fila `collection_projection_v3` só cresce) e o PostgREST usa 10 conexões, contra 30 na produção. Com 17 janelas e 40 usuários o Mac esquenta e corta o processador pela metade (`pmset -g therm`); confira antes de acreditar em qualquer tempo. Nunca importe lotes durante a medição.

Resultado de 15/12/2026, em 45 minutos: 3.813 leituras aprovadas, todas gravadas, nenhuma em dobro, 166 repetições de propósito barradas. Achou duas consultas pedidas a cada peça que pioram com o volume, corrigidas em `20261215170000` e `20261215173000`.

## Na máquina da produção, com uma cópia isolada

Mede se o servidor da Hostinger aguenta. Só entre 20h e 5h, fora dos backups (02:30, 03:10, domingo 04:30, dia 2 às 05:00). `infra/hostinger/ensaio/leoflow-ensaio` cria a cópia em `/opt/leoflow-ensaio`, com rede sem saída para a internet, nenhuma porta publicada e segredos novos. Do banco da produção só lê.

1. `leoflow-ensaio conferir`, depois `preparar`. Para se faltar memória, disco ou se houver backup rodando.
2. `leoflow-ensaio admin`: guarde a saída em arquivo 0600 neste computador e aponte `FABRICA_ADMIN` para ele.
3. Túnel: `ssh -N -L 18000:<ip de "endereco">:8000 leoflow-vps`. Site: comandos no topo de `tests/load/fabrica/servir-copia.mjs`, com a chave pública de `endereco`; abre em http://127.0.0.1:4180.
4. `leoflow-ensaio vigiar` num terminal durante todo o ensaio: mede cópia e produção a cada 5 s e derruba a cópia se a produção demorar mais de 1,5 s ou a memória livre cair abaixo de 1,2 GB por três medidas seguidas.
5. Repita os passos do banco de teste com `FABRICA_ALVO=copia` e `FABRICA_CHAVE_PUBLICA`.
6. `leoflow-ensaio apagar` ao fim, sempre. A cópia tem dados reais de clientes. Se ninguém apagar, ela some sozinha 3 horas depois (não prepare entre 23h30 e 3h30: encostaria nos backups) de `preparar`.

O alvo `copia` cadastra os colaboradores no 3º turno (22h30 às 6h), porque os indicadores do posto só contam leituras dentro do turno. Para rodar antes das 22h30, troque `turno` e `horario` em `config.mjs`.

### Resultado de 15/12/2026, das 23h30 às 00h17

17 postos, uma peça a cada 8 s em cada um, mais 40 usuários. Importar 2.800 a 3.000 peças com imagens levou pouco mais de 2 minutos por lote.

| Medição | Consultas | Leitura típica | 95% até | 99% até | Processador (de 400%) | Consultas com falha |
|---|---|---|---|---|---|---|
| Funções como estão na produção | uma página a cada 10 s | 1,9 s | 9,5 s | 17,3 s | 359% | 586 de 19.508 |
| Com as três correções de 15/12 | uma página a cada 10 s | 0,5 s | 2,4 s | 3,9 s | 361% | 352 de 28.531 |
| Com as três correções de 15/12 | uma página a cada 40 s (`--pausa 40`) | 0,16 s | 1,0 s | 2,0 s | 231% | 2 de 11.988 |

4.180 leituras aprovadas, 4.180 gravadas, nenhuma em dobro. A produção respondeu em no máximo 0,17 s durante todo o ensaio.

Dois achados corrigidos em 16/12/2026, provados com `tests/workspace-scope/piece-and-replacement-scope.sql`:

- Situação e detalhes da peça usavam o caminho lento porque o contrato `collection_piece_status_contract_valid_v1()` não reconhecia a nova `current_profile_readable_order_ids`. Renovar só a assinatura esconderia peças de lotes planejados sem leitura: o caminho rápido tinha uma cópia antiga da regra de lotes. `20261216040000` troca a cópia por uma chamada à regra atual. **Ao mudar `current_profile_readable_lot_ids_uncached_v1`, mude junto `current_profile_readable_lot_ids_among_v1`** (mesmo texto, limitado aos lotes pedidos) e renove o contrato; sem isso o caminho rápido se desliga sozinho e a coleta volta a ficar lenta, sem erro.
- `/reposicao` refazia `ws_matches_in_sector` e `has_permission` nas 22 mil linhas de `replacement_orders` a cada consulta (1 a 1,8 s com o banco livre, cancelada sob carga: 288 das 352 falhas da segunda medição). `20261216041500` usa a posse indexada que a `workspace_selected_read` da mesma tabela já usava e pergunta cada permissão uma vez: 1.078 ms medidos na produção, 52 ms na cópia local com a correção e o mesmo volume. Quem enxerga o quê não muda; só o perfil desativado, que recebia erro, passa a receber lista vazia.

### Velocidade da leitura, 17/12/2026

Medido nas telas reais, na cópia deste computador, com 94.600 peças e 22 mil reposições (mesmo porte da produção), uma leitura por vez, de apertar Enter até o resultado aparecer:

| Tela | Versão | Típica | Mais lenta | Acima de 1 s |
|---|---|---|---|---|
| Coleta | a que está na produção | 0,15 s | 0,82 s | 0 de 40 |
| Posto de Reposição | a que está na produção | 2,9 s | 4,5 s | 15 de 15 |
| Posto de Reposição | com `20261217140000` | 0,26 s | 0,7 s | 0 de 15 |

- **Meça pela tela, não só pela função.** O gatilho `trg_sync_replacement_trail_from_reading` roda no fechamento da gravação: não entra no tempo da função nem no `pg_stat_statements`, e é metade da espera. Num teste em SQL, use `SET CONSTRAINTS ALL IMMEDIATE` antes de parar o relógio.
- Na leitura do Posto (marca `acprod.replacement_station_read`), o progresso do lote geral vai para `private.collection_batch_refresh_requests_v1` e é refeito por `refresh-stale-collection-snapshots-v1` em até 30 s. **Nova alteração de peça dentro dessa gravação cai na mesma fila**; se precisar do lote geral na hora, recalcule de propósito.
- Excluir um lote deixa o contexto da célula com o código antigo e sem identificador. `20261217141000` trata isso como célula sem lote ativo; antes o painel somava a fábrica inteira (96 mil peças, até 4,9 s na produção).
- Os avisos ao vivo do Posto (canal `replacement:cell:<célula>`) dependem da regra `replacement_cell_broadcast_read`. Até `20261217150000`, contas que não eram de administrador, gerente ou supervisor viam "Realtime da célula: Indisponível". Na cópia local, com a regra nova, o aviso aparece em 0,6 s e a fila se atualiza sozinha. As contas do posto não enxergam `operator_cell_assignments`: uma regra de canal que leia essa tabela direto nega sempre.
- Provas, só em banco local: `tests/workspace-scope/replacement-station-fast-read.sql`, `collection-panel-without-lot.sql` e `replacement-station-live-notices.sql`.
