# Provas nativas locais da correção de lock e da guarda do próprio cache

Estas são evidências locais, sem chamadas remotas ou afirmação de capacidade. Os arquivos JSON são cópias integrais byte a byte, incluindo checks, role parity, observações, limitações e encerramento dos clusters PostgreSQL 17 por Unix socket. Contagens de conexões técnicas não representam máquinas nem sessões Auth independentes de carga.

## Proveniência distinta

Os testes da correção foram executados sobre **HEAD 40aaf35d8f421e54f70bf712a8676e1bb53c666f com worktree dirty**. O conteúdo WIP testado é identificado por hot path SHA-256 **225ec4510b3e96b0a2e44b8a886fe39e797cab07632a1d823c96d1facf08ec89** e read body MD5 **5d2005243beffc8c6d708efa77b51a75**. Não chamar isso de teste do conteúdo limpo do commit 40.

O baseline do contraexemplo corresponde ao hot path **636795c9b8e3470ef14d2d81ffbd456016688abc1e09cdab816db86cf3388090**, read body **e49dba5cd42840f40678eaf7858bca0e**, registrado também no marco HTTP remoto 40. Nenhuma aplicação remota da correção WIP foi executada ou comprovada por esta unidade. Os dois conteúdos não podem ser confundidos.

| Evidência | Resultado e interpretação |
| --- | --- |
| `guarded.result.json` e summary | PASS: 22 checks, 6 verificações do caminho de revisão e 2 casos DDL na superfície do próprio cache; clusters encerrados. |
| `late-fill.result.json` e summary | PASS: 48 cenários, duas fixtures de core tuples; clusters encerrados. |
| `cold-waiters-run2.result.json` | PASS: 12 checks refinados, incluindo ZC001 após a barreira e acesso revogado durante a espera; clusters encerrados. SHA-256 conferido com a revisão independente: `9d02088cfd3945c8e249dbe66d4b7d576a69e10a41eb24bd9cbdbd921c59ec78`. |
| `primitive.result.json` | Quatro provas do comportamento de locks/subtransações e preservação de lock do pai; cluster encerrado. |
| `baseline-own-cache-counterexample.result.json` | **REPRODUCED**, dois contraexemplos no baseline anterior. É demonstração da falha que motivou a correção, não PASS da correção nem erro a esconder. |

O primeiro harness do contraexemplo falhou antes da reprodução e é preservado no arquivo durável de investigação; esta seleção versionável contém a reprodução posterior completa. Cold run1 também permanece no arquivo de investigação; run2 é a prova refinada nesta seleção.

A unidade não substitui equivalência industrial, HTTP/SPA integrado no SHA final, carga de 100 leitores ou ensaio misto sustentado. `capacity_claim=false` e ausência de SLO remoto permanecem. Não há contas reais, credenciais, uso financeiro ou arquivos de autenticação nesta seleção. A varredura local passou; secretlint do repositório deve ser executado pelo coordenador. Nenhum SQL foi executado ao copiar estes arquivos.
