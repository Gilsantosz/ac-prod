# Modais — referências 1 e 4

A revisão final está em **`parity-after/`**, com fonte, medição e comparação descritas em [parity-refinement.md](parity-refinement.md). A revisão anterior foi preservada integralmente em `parity-before/`. O recibo atual diferencia os componentes verificados, os dez contextos de navegador e a retomada isolada das suítes antigas, aprovada em 13/13 sem mudar fonte, asserts ou timeouts.

Implementação local sobre `3e937a1df6af0911a84b9aa338266601b86ce9d8`, repositório `Gilsantosz/ac-prod`, branch `codex/leoflow-reference-block2-20261102`. Sem commit, publicação, migração ou chamada remota de negócio.

## Composição

A referência 1 foi aplicada ao modal CSV com três etapas, arquivo selecionado ao lado da área de arrastar/soltar, quatro campos principais e painel lateral de resumo, progresso e prévia. Os botões de prévia e aplicação continuam chamando os handlers existentes com suas mesmas guardas. Escolher, arrastar ou remover um arquivo nunca aplica um relatório.

Os sete campos operacionais foram preservados: código de barras, lote, pedido, quantidade, Item, descrição e cliente. Lote, pedido e identificação adicional ficam em “Conferir colunas do arquivo”. Localização e observação permitem selecionar colunas reais e conferir os valores por linha na prévia local. A ajuda explica que as colunas originais permanecem nos bytes do CSV, sem criar uma nova associação, localização operacional ou alteração do cadastro. Esses dois seletores não entram no payload operacional; nenhuma chave inexistente foi adicionada ao serviço.

A referência 4 foi aplicada ao conteúdo compartilhado de detalhes: quatro identificadores, identificação/esquema e roteiro/códigos em duas colunas, motivos/revisão na faixa inferior e ações no rodapé. O desenho real ou esquema dimensional continua no componente existente, com o aviso de desenho não oficial quando aplicável. Não foram acrescentados furos, programas, códigos, eventos ou horários que não existam nos dados. Os códigos vetoriais completos permanecem em “Ver códigos de barras da peça”. A impressão direta do relatório permanece acessível por botão de ícone com nome acessível completo.

`OrderConsultation` usa `CONSULTATION_PIECE_DIALOG_CLASS`. `MesAlertFullDetailDialog` mantém classe externa, foco e ações dos hosts legados. O opt-in `pieceDialogClassName` / `pieceActions` do Buscar apresenta o rodapé da referência, a confirmação de reposição pelo serviço canônico e o link autorizado para Rastreabilidade; a ausência do opt-in preserva o host anterior. O Buscar pode reutilizar esse loader validado com `target.kind='piece'`, evitando uma segunda leitura ou uma normalização divergente.

## Diferenças demonstrativas que não podem virar fatos operacionais

- A imagem 1 mostra 10 MB. O fluxo real está limitado a 2 MB no serviço, no worker cliente, no parser SQL, no preview base64 e na constraint de `private.external_packaging_imports.file_bytes`. O modal informa 2 MB. Referências: `src/lib/externalPackagingService.js`, `src/lib/externalCsvClient.js`, `supabase/migrations/20261017202241_external_packaging_missing_list.sql` (constraint e parser/preview). Nenhum limite foi contornado.
- O arquivo continua limitado a 20.000 peças faltantes declaradas.
- O backend atual não fornece um total separado de peças já embaladas. Esse indicador mostra “—” quando indisponível; não é inferido do complemento, dos filtros visíveis ou de outra população.
- `invalid_count` representa linhas inválidas/não identificadas, portanto o indicador usa esse significado em vez de prometer que todas seriam peças não encontradas.
- As figuras de exemplo contêm códigos, cliente, usinagem e desenho demonstrativos. A aplicação exibe os dados reais disponíveis ou “Não informado”, sem usar os exemplos como cadastro.

## Evidências e validação

As pastas `before/` e `after/` contêm capturas em 1440 e 390 px, claro e escuro. A fixture inicial é a mesma no antes/depois; as capturas `csv-context-*` mostram uma segunda fixture explícita com localização/observação. As capturas mobile adicionais mostram o resumo CSV e os painéis inferiores de detalhes após rolar o contêiner.

O E2E bloqueia websockets Supabase e intercepta todas as APIs, inclusive autenticação sintética. O teste comprova ausência de mutações de negócio e erros da página, declaração obrigatória, habilitação guardada da aplicação, exibição dos campos opcionais, acesso aos códigos de barras, ações da peça correta, fechamento e ausência de overflow horizontal. Nenhuma aplicação real, impressão física ou carga concorrente é afirmada.

A suíte existente de CSV mantém os cenários de durabilidade, retry, resultado perdido, idempotência, permissão revogada, troca de lote/setor, cancelamento parcial, conflitos, resolução individual/em lote e geração de prévia sem aplicação automática. Dois testes adicionais cobrem drag/drop sob leitura em andamento e remoção segura do draft, além do mapeamento local por linha sem alteração do payload operacional. Nenhuma assertion existente foi removida ou reduzida.

Consulte `receipt.json` para o refinamento atual, limites e hashes dos artefatos. O recibo anterior está preservado em `parity-before/receipt.json`. A cópia de revisão externa contém os mesmos arquivos e checksums.
