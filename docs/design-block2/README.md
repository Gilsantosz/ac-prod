# LeoFlow — bloco de sete referências

Base: 3e937a1df6af0911a84b9aa338266601b86ce9d8; repositório Gilsantosz/ac-prod; branch codex/leoflow-reference-block2-20261102. A galeria index.html compara as sete referências às capturas reais.

Páginas novas ativas: /pcp/historico e /relatorio-producao-manual; /baixa-manual reativada. Router com47páginas, catálogo/sidebar com permissões. Aliases e /pcp?tab=history mantidos.

Validação: modal10contextos, histórico/busca4contextos+desenhooriginalBMP, baixa9E2E, relatório4contextos+OCR4E2E, regressões antigas e47rotas reais. Logs/receipts por área e validation/. Lint, tipos, build/PWA e orçamento de carregamento aprovados. Entrada681216/800000B; JSinicial1519281/1700000B. Node manual-volume12/12. Rootinspecionou as sete capturas e PDFfinal.

Contratos: CSVmantém2MB/20milpeças do backend, resumo não inventa metadados, desenhos originais são prioritários, baixa usa writer atômico/idempotente inalterado. Nenhuma migration/API/infra/crédito novo, nenhuma escrita real de negócio noQA. Testes de capacidade continuam suspensos.

A validação local usa componentes e providers reais com respostas sintéticas. Fonte, merge, Cloudflare e artefato servido são comprovados separadamente antes de declarar produção atualizada.


Correções focais após os primeiros checks oficiais: retorno ao importador no Histórico standalone, foco estável nas abas, status do relatório sem sobreposição no mobile e nome acessível da ampliação de desenho. Os testes legados de CSV/PCP seguem a nova composição com as mesmas verificações de dados, geometria, isolamento e zero gravações. Registros em validation/release-ui-fixes.json; nenhum timeout/guard/CI foi alterado.

Último gate focal: os9casos de baixa manual também passaram sob o prefixo/ac-prod/usado noCI (harness com caminhos relativos, mesmo componente/providers). Os5cenários visuais legados,2extras revalidados e o percurso completo deKanban390px passaram sem mudar timeouts,asserções de negócio ouCI. Evidências em manual-entry/parity-validation,legacy-visual-parity evalidation/kanban-390.txt.
