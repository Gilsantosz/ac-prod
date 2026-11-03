# Revisão das 12 referências — 03/11/2026

O critério desta revisão é o que a pessoa vê ao abrir cada destino: hierarquia, localização dos controles, largura relativa dos painéis e comportamento com dados vazios. As imagens de referência não são usadas como fundo nem como fonte de registros ou indicadores.

| Tela | Destino principal | Composição a conferir |
| --- | --- | --- |
| Downloads & Backups | /downloads-backups | Quatro indicadores, abas, barra de arquivos, tabela e integração Drive à direita. |
| Apontamento MES | /entrada | Identificação do posto; contexto de operador/célula/turno, três áreas de trabalho, formulário e histórico. |
| Logs do Sistema | /logs-sistema | Cabeçalho com ações, filtros alinhados, linha expansível e paginação. |
| Logs de Integridade e Rastreabilidade | /logs-integridade | Filtros de lote, peça, validação e datas; nove colunas de rastreio e detalhes. |
| Prévia do relatório operacional | /relatorio-operacional | Filtros no cabeçalho, faixa do relatório, indicadores, três painéis de análise e lotes. |
| Controle Estatístico | /qualidade/controle-estatistico | Período/célula no topo, abas de cartas, NCs, inspeções e ações; quatro indicadores e carta p/u. |
| Configurações | /configuracoes | Seis áreas, regras por perfil/célula/setor, campos com unidades, atalhos e rodapé de ações. |
| Gestão de Operadores | /operadores | Indicadores com ícones à esquerda, filtros e seletor de visualização, lista de oito linhas por página e ações por operador. |
| Não Conformidades & 5W2H | /qualidade/nao-conformidades | Duas barras de filtros e linha expandida com plano 5W2H, evidências e histórico. |
| Alertas e automações | /automacoes | Busca e criação no topo, abas, tabela de regras e editor lateral. |
| Embalagem (Scan-to-Pack) | /embalagem | Fila, volume e relação de peças lado a lado, inclusive antes de selecionar uma capa. |
| Expedição de Cargas | /expedicao | Fila, transporte/conferência, volumes faltantes e checklist. |

Os links anteriores por aba em Configurações, Qualidade e Copilot continuam válidos. O catálogo e a busca no menu aplicam a permissão antes de exibir o destino. O acesso ao apontamento exige operador autorizado; a prévia consulta dados sem criar um agendamento. A embalagem física e a liberação da carga continuam no Promob.

Quando não há amostra, cota ou quantidade disponível, a tela informa essa ausência. O turno não é atribuído a uma NC por aproximação de horário. A entrada de arquivos usa o fluxo de importação autorizado, e o Drive exige sua configuração real. A demonstração de movimentos, amostras e lotes nos testes usa dados sintéticos interceptados.

As suítes Playwright guardam as capturas para desktop claro e celular escuro em test-results/reference-fidelity. O workflow Selected sector isolation preserva os PNGs em artefatos separados antes do teste de paginação. A publicação usa a mesma proteção de versão, banco, permissões e isolamento dos demais releases do LeoFlow.

## Verificação lado a lado

A primeira execução registrou 24 capturas principais (12 destinos em desktop claro e celular escuro). A inspeção desses arquivos orientou os ajustes de datas em português, contraste de situação, paginação, botões do editor, números de peça e leitura do 5W2H no celular. A lista de NCs usa seus filtros reais ao exportar; a solicitação aberta a partir da prévia conserva o recorte autorizado, conferindo novamente no momento de gerar. A nova geração pode refletir mudanças ocorridas após a prévia. As tabelas vazias preservam cabeçalhos e não confundem uma falha de consulta com zero registros.
