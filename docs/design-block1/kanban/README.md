# Referência 3 — Histórico do Kanban

O cabeçalho traz setor, turno e data; as abas apresentam Visão Geral, Quadro e Histórico. A busca existente continua acessível pelo ícone. À esquerda ficam lotes, clientes, etapas e seleção; à direita, a identificação completa, cinco leituras iniciais e a linha do tempo compacta, com expansão das listas. Pedido, origem externa, falhas de leitura e limites de autorização continuam disponíveis.

A data representa o histórico até o fim do dia selecionado. Os turnos vêm das leituras do lote consultado; uma escolha inexistente volta para Todos os turnos ao mudar de lote. O pedido foi mantido na identificação e a data de prazo sem horário conserva o dia no fuso de Brasília.

11 testes unitários existentes e 4 percursos Chromium passaram. Os percursos incluem desktop/mobile e claro/escuro, filtros, expansão, troca de lote e retirada de detalhe anterior. Nenhuma consulta de negócio ou escrita foi feita em produção. Os PNGs e seus hashes estão em comparison-files.json.

Comandos locais, com servidor isolado configurado e APIs sintéticas:

```
npx vitest run src/pages/Traceability.naming.test.jsx src/components/traceability/LotTimeline.externalHistory.test.jsx --maxWorkers=1 --minWorkers=1
PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:4204/ac-prod/ npx playwright test tests/e2e/block1-kanban-reference.spec.js --workers=1
```

Revisão final de paridade: espaçamento da página e larguras dos filtros alinhados à referência; cronologia em linhas compactas com metadados de origem preservados inline, pontos de etapa de14px no desktop e tabela legível. Repetidos os quatro contextos e três arquivos unitários; sem alterações em consultas, handlers ou modais.
