# Atualização visual — referências de configurações, qualidade e operação

## Objetivo

Aplicar as referências fornecidas às telas reais do LeoFlow, mantendo dados autorizados, persistência existente, responsividade e tema escuro. As imagens orientam a hierarquia, os cartões, as tabelas, as cores e as ações; números de exemplo não são usados como dados de produção.

## Telas entregues

| Área | Comportamento |
| --- | --- |
| Configurações | Navegação por contexto, acesso e sessões, atalhos e salvamento existentes. |
| Alertas e automações | Listagem compacta, busca por regra/condição/célula, editor e estados explícitos. |
| Logs do sistema | Filtros, ações identificadas por cor, detalhes expansíveis e busca por UUID válido. |
| Integridade e rastreabilidade | Filtros de lote/peça/data/validação, detalhes, paginação e exportação. |
| Downloads e backups | Consulta paginada, tipo, tamanho, retenção, situação e integração Drive. |
| Referências de pessoas | Empregadores, calendários, competências/habilitações e homologação. |
| Operadores | Quatro indicadores, filtros, ordenação, lista/cartões e ações autorizadas. |
| Seleção de setor | Identidade LSM/CS, células e autorização provenientes do contexto real. |
| Envio de relatórios | Canal, formulário, prévia confirmada e envios configurados em três áreas. |
| Prévia operacional | Indicadores, leitura operacional, recomendações, eficiência por célula e lotes paginados. |
| Controle estatístico | Cartas p e u com amostras reais, média ponderada e limites por tamanho da amostra. |
| Não conformidades | Filtros, estados, expansão do plano 5W2H e ações existentes. |
| Catálogo 6M | Cartões por categoria e editor lateral conectado ao catálogo. |
| Apontamento MES | Contexto, formulário, resumo da hora, histórico e correção/duplicação. |
| Embalagem | Consulta de capas/lotes, volumes e peças; paginação real da fila. |
| Expedição | Consulta de cargas, transporte e conferência; paginação real da fila. |

## Regras de integração

- As operações físicas de embalagem e expedição continuam no Promob. As rotas foram reativadas para consulta no LeoFlow, com permissão de visualização e bloqueio explícito de todos os handlers de gravação, inclusive para administrador.
- A criação de NC segue o fluxo de coleta existente e suas permissões. Nenhum endpoint ou modelo de dados foi inventado.
- A meta de rejeição aparece como não definida quando não existe configuração. A interface de backups não inventa cota de armazenamento; o tamanho mostrado corresponde à página identificada.
- Google Drive depende da configuração e do OAuth já existentes. O estado habilitado não é apresentado como prova de autenticação.
- Um novo agendamento de relatório é preparado sem disparar mensagens. Envio e ativação continuam sujeitos às ações e confirmações existentes.
- Esta revisão visual não cria migrações, não altera políticas de RLS e não adiciona recursos pagos.
- A atualização independente do bloco 2, integrada pelo PR #301, foi preservada na conciliação com a nova main. Histórico PCP, relatório de produção manual e baixas manuais continuam ativos junto das consultas de Embalagem e Expedição.

## Correções de comportamento

- Backups além dos primeiros 100 registros podem ser consultados; totais do Drive usam contagens exatas em vez de uma amostra de 1.000 linhas.
- Falhas de consulta permanecem visíveis e não são convertidas em totais fictícios.
- A sincronização Drive ignora cópias já confirmadas e avança pelos pendentes. Falhas parciais mostram as quantidades de sucesso e erro. A atualização da função preserva JWT e os imports publicados; a reversão exata da versão 10 e os hashes do patch estão registrados nesta pasta.
- Estados de integridade desconhecidos são neutros, sem indicação falsa de aprovação.
- Downloads e exportações recusam a conclusão após mudança do setor autorizado.
- Exportações HTML e PDF não cortam linhas silenciosamente. O PDF aplica o limite explícito de 5.000 linhas já utilizado pelo sistema; formatos tabulares permanecem disponíveis para recortes maiores.
- O formulário MES preserva campos após falha e impede repetição de envio enquanto está salvando.
- A consulta da meta do MES depende do número de horas, eliminando a repetição causada por uma função recriada durante a renderização.
- Encerrar uma NC preserva suas observações anteriores e acrescenta a justificativa. Uma edição concorrente é recusada pela comparação atômica de texto e versão, sem sobrescrever dados nem registrar sucesso indevido.
- Indicadores de turno consideram o fuso e turnos que atravessam a meia-noite. Eles descrevem o horário cadastrado, sem simular registro de presença.

## Verificação

Testes unitários e de integração cobrem as alterações de consultas, permissões, estados, formulários, cálculos e exportações. Os cenários de navegador usam somente identidades e registros sintéticos, com requisições ao backend interceptadas. Há capturas desktop de 1.440 px em tema claro e celular de 390 px em tema escuro, verificações de overflow horizontal e de erros JavaScript.

Os 168 testes locais em 29 arquivos e os oito cenários de navegador das quatro suítes passaram. Os testes do seletor de backups executam os filtros do cliente Supabase contra PostgreSQL PGlite isolado, incluindo pendentes mais antigos que 50 cópias já concluídas, progressão de lotes, campos nulos e recópia explícita.

A conciliação das rotas com o PR #301 passou em 76 testes de catálogo e navegação. O smoke global de tema passou em 28 cenários, preservando contraste, portais, persistência, sincronização entre abas e ausência de overflow. O cenário original de configurações/qualidade passou em desktop claro e celular escuro com o seletor exato da mensagem de log.

Os 31 cenários originais de relatórios passaram após a adaptação dos seletores aos formulários inline, mantendo as verificações de payload, pausas, destinatários, troca de setor, erros, permissões e ausência de envio real. Os formulários receberam regiões com nomes acessíveis para navegação assistiva. Os três cenários de logs passaram abrindo explicitamente a seção recolhível de dados da operação antes de verificar o JSON, sem alterar a consulta sob demanda.

O cenário de edição de automação existente passou com o nome acessível específico do botão, mantendo a pausa e comprovando que o campo de ativação não é alterado pelo salvamento da regra.

O fluxo completo de rastreabilidade passou com um defeito sintético ativo no catálogo 6M. A confirmação de rejeição continua bloqueada sem um motivo cadastrado; o cenário seleciona o motivo real da fixture e comprova exatamente uma RPC com identificação, categoria, severidade, disposição e observações, além das verificações originais de coleta aprovada, duplicada e fora de etapa.

A conciliação com a atualização de Pessoas e Capacidade já publicada pelo PR #303 conserva as ausências no relatório diário, o planejamento de férias e os vínculos de pessoas. A tela de referências reutiliza o diretório com navegação por teclado e mantém busca sem acentos, autorização por perfil e revisão no salvamento. Os 27 testes de configuração e workspace e os dois cenários de Pessoas (desktop claro e celular escuro) passaram. A apresentação incorporada em Configurações usa as mesmas cores de superfícies e botões nos dois temas. Os seis cenários de interatividade passaram, incluindo 40 páginas, quatro redirecionamentos de configurações, páginas públicas, acesso negado e navegação durante a prévia PCP, sem confirmar uma importação. Build, lint e verificação de tipos também passaram com a main integrada.

Comandos de verificação:

```sh
npm run lint
npm run typecheck
npm run build
npm run test:unit
npx playwright test tests/e2e/admin-reference-v3.spec.js tests/e2e/people-reference-v3.spec.js tests/e2e/quality-reference-v3.spec.js tests/e2e/operations-reference-v3.spec.js --project=chromium
```

A publicação segue os gates existentes do repositório e do Cloudflare. A verificação final compara o commit publicado em `/build-info.json` e abre as rotas no sistema real, sem enviar mensagens, gerar backups, criar lançamentos ou alterar cadastros durante a conferência.
