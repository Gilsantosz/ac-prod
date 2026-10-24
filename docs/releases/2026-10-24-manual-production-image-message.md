# Importar produção manual por imagem ou mensagem

No Resumo Diário, abra **Relatar produção manual → Importar imagem ou mensagem**. É possível escolher foto/print na galeria, fotografar pelo celular ou colar uma mensagem. O reconhecimento oferece texto e quantidades editáveis para conferência antes de preencher o relatório. O botão **Salvar / atualizar relatório** continua responsável pela gravação na RPC existente, com revisão, recuperação de rascunho e separação dos apontamentos manuais.

A imagem é decodificada e lida em um worker local usando os arquivos OCR do próprio domínio, carregados sob demanda. Há cancelamento, limite de 12 MB/24 megapixels, redução da resolução e tempo máximo de um minuto. Trocar o setor/data ou sair do editor invalida a operação; uma resposta tardia não pode preencher outro relatório.

O importador reconhece a mensagem de produção existente, seus turnos, supervisores, itens, unidades e totais. Substitui somente as quantidades revisadas dos mesmos itens/turnos e recalcula seus totais; outros valores, ausências, observações e mensagens digitadas são preservados. Os nomes dos supervisores só são alterados nos turnos selecionados. Não soma novamente um total informado nem escolhe o turno de um total diário isolado. Itens não identificados podem ser associados ou desmarcados na prévia. Datas/setores divergentes, quantidades incompatíveis, unidades diferentes e duplicidade de item/turno requerem correção explícita. Ausências continuam na seção própria e não são criadas por reconhecimento de imagem.

## Validação

- 59 verificações unitárias/de formulário: interpretação da mensagem de dois turnos, separadores brasileiros, edição e reimportação sem soma repetida, preservação de outros campos, data/setor/unidade/duplicidade, OCR cancelável e limitado, galeria, recuperação e salvamento pelo fluxo existente.
- 3 jornadas Playwright com todas as APIs de produção interceptadas: mensagem, revisão, gravação e recarga em 1440/390 px; foto PNG real reconhecida pelo worker OCR local e gravada apenas após revisão.
- TypeScript, ESLint, build de produção, orçamento inicial de carregamento e diff-check.
- Nenhuma migração ou alteração de registros de produção necessária.
