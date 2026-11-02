# Referências de férias, planejamento e ausências — bloco 3

Escopo: referências 6 (lista de férias), 7 (Ausências), 8 (revisão de aprovação) e 10 (gerador). Base de comparação: ed1aa38e06f9067a2127875a60645dc247aa3ba5. As capturas usam APIs interceptadas e registros explicitamente sintéticos; não escrevem no negócio remoto.

A lista conserva etapas, aprovação, cancelamento, edição, compartilhamento e períodos anteriores. Ações secundárias ficam no menu da linha. A aprovação continua exigindo salvar a preparação e confirmar separadamente, com a revisão recebida. A origem da ausência mantém seu ID e destino; `?absence=<uuid>` só resolve registros presentes no recorte autorizado.

O gerador conserva a heurística de cobertura. A comparação produtiva usa o helper `peopleVacationProductionImpact` com jornada, modelo validado e amostra observada de histórico encerrado. Avalia até oito janelas de cobertura por colaborador em Worker local cancelável, com limite de 45 segundos. Dados incompletos ou falha mantêm o fallback, explicitamente rotulado, sem criar taxa por pessoa ou somar unidades físicas distintas. Os links de pré-requisitos abrem os editores existentes autorizados na página de capacidade.

## Validação preparada

- Focais: revisão/aprovação, calendário/abono, gerador, ranking limitado, fallback, cancelamento de Worker, conflitos somente com base validada e seleção autorizada de ausências.
- Harness: `tests/e2e/block3-vacation-references.spec.js`, quatro contextos 1440×1000 claro/escuro e 390×844 claro/escuro, mesmas quatro referências antes/depois.
- Execução concluída em janela serial coordenada: 59 focais PASS; 30 revalidados após dates nativos PASS; 4 contextos antes válidos; 5 funcionais depois PASS; 4 contextos visuais finais PASS; Worker final e revisão mobile PASS. Veja receipt.json e logs para os recortes exatos.

Resultados, comandos, hashes, limites, correções observadas e handoff estão em receipt.json. O manifesto inclui todas as capturas e recibos. Não houve alteração remota, commit ou push.

Refinamento final da referência 8 preparado após revisão do root: overlay claro sem blur e ações/documentos/CLT em “Mais ações”, fechado. As quatro recapturas focais finais passaram (25,5s); o recorte Workflow/gerador/motor passou 42/42 (9,16s). A referência 8 final foi inspecionada em desktop/mobile.

O novo contrato de score exige bases homogêneas (meta ou modelo) para ranking. O Worker identificou corretamente bases mistas na fixture compartilhada de metas por dia útil; esse caso original permanece como teste de fallback seguro. O cenário separado de modelo sem meta declara metas vazias, com todas as asserções originais preservadas. Os dois casos finais passaram (17,6s). A descoberta e asserções originais estão nos logs. O gerador também aguarda a consulta de metas e invalida resultados quando essa base muda; os 11 testes de interface passaram (5,11s).

Estado final: fontes próprias congeladas; porta 4203 e CPU entregues livres a B/root. Nenhum teste, build, servidor ou browser deste responsável permanece em execução. Sem commit, push, deploy ou escrita remota de negócio.
