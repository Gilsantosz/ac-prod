# Conferência visual da referência 1

Revisão da composição sobre `bbd49efa13c78f23844604c85a20a294ad0e0438`, comparando a imagem fornecida `codex-clipboard-9790d40f-1274-42d6-a447-05ef06898092.png` com as capturas completas da consulta. Valores, clientes e estados das capturas continuam sintéticos; nenhum valor da imagem foi fabricado no produto.

| Área conferida | Diferença observada | Ajuste final |
| --- | --- | --- |
| Busca desktop | Campo de código absorvia aproximadamente 535 px; acesso rápido limitado a 250 px | Tipo/número/Consultar com 240/220/134 px e acesso rápido com 288 px, medidos no browser. O atalho atual usa o cliente real já carregado, sem nova consulta; contexto de arquivo permanece no catálogo e na identificação |
| Cabeçalho | Atualizar aparecia antes da consulta pelo celular | Mesma ordem visual e de teclado da referência: celular com câmera, depois Atualizar. Setor mantido como contexto textual |
| Filtros das peças | Categoria aparecia antes de Situação | JSX e foco seguem Situação → Categoria; mesmos values, handlers e reset de seleção |
| Detalhes da tabela | Seta diagonal, sem olho | Olho + Detalhes + chevron, com mesmo nome acessível, ID e handler; coluna Ações visível |
| Situação | Pendentes sem cor ou ponto | Ponto e tints por estado verdadeiro: pendente/roteiro a revisar/faltante documentado em âmbar, concluída em verde e bloqueada em vermelho. Nenhum pendente foi renomeado para Em andamento |
| Documentos do lote | Download e impressão disputavam a faixa principal | Relatório PDF, Etiquetas e Organizar cards na faixa; Imprimir PDF preservado em Mais ações do lote. Nomes acessíveis anteriores mantidos |
| CSV | Todas as ações estavam no topo e estatísticas separadas embaixo | Título/arquivo e conciliação no topo; estatísticas, download e faltantes na segunda linha. Atualizar continua dentro do disclosure de faltantes/histórico, com mesmo aria-label, guardas e handler |
| Símbolos e tags | Ícones antigos de porta aberta/árvore e todas as tags da tabela azuis | Mapa de glifos local da consulta, portas fechadas e martelo; tags com a mesma família de cores dos cards, mantendo todos os destaques, embalagem, revisão e retrabalho existentes |
| Indicadores | Quantidade positiva acionava contorno azul completo sem ser seleção | Bordas externas neutras e acento esquerdo preservado. Foco e qualquer estado aria-pressed verdadeiro continuam destacados |

O catálogo permanente de lotes continua sendo a alteração expressamente solicitada sobre a referência. A página mede **1.347 px**, incluindo os **150 px** do catálogo. Não foram criados estados, contagens, ações de envio ou consultas adicionais para aproximar a captura da imagem.

Validação final:

- **159/159 testes Vitest**, dez arquivos, 58,89 s: mesmos contratos de classificação, documentos, CSV, seleção, revisão, limites e isolamento.
- **6/6 testes Chromium**, 28,2 s: 1440/390 claro e escuro, acesso permanente aos lotes, troca por UUID, seleção, menus, Escape/foco e ausência de overflow. Incluem medição exata da busca 240/220/134/288 e abertura do menu documental dentro do viewport.
- **2/2 cenários existentes de paginação v2**, 8,0 s, em servidor separado com `VITE_CONSULTATION_PAGING_V2=true`: 123 itens selecionados, cursor 50, item 51 marcado na página seguinte, item 123 encontrado pelo filtro e zero leitura integral antecipada.
- ESLint e diff-check focados aprovados. Capturas inspecionadas em desktop claro/escuro e mobile escuro.

Os três componentes de detalhe e todo o JSX dos modais de reposição, etiquetas, peça, revisão documental e CSV continuam idênticos à base. O escopo de hash do JSX dos modais termina antes dos helpers de apresentação: o helper `Metric`, que estava incluído no antigo hash do fim inteiro do arquivo, passou a usar somente o glifo local da referência. Seu valor e handler continuam iguais; o helper de orientação do rolo não foi alterado.

Evidências: [desktop claro](after/content-1440-light.png), [desktop escuro](after/content-1440-dark.png), [mobile claro](after/content-390-light.png), [mobile escuro](after/content-390-dark.png), [recibo final](receipt.json) e [preservação dos detalhes/modais](preservation.json). O pacote externo ROOT/review também conserva a captura anterior desta revisão em `consultation/parity-before`.
