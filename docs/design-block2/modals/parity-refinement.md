# Refinamento de paridade — modais 1 e 4

A revisão anterior foi preservada antes da alteração em `parity-before/`: capturas novas em desktop/mobile, claro/escuro e nos enquadramentos das referências, cópia das fontes afetadas, e cópia integral do `after/`, README, recibo e hashes anteriores. A referência 1 tem 1256 × 764 pixels; a referência 4 tem 1020 × 716 pixels. Foi mantido também o ensaio em 1018 × 714 solicitado na coordenação.

## Composição refinada

O overlay segue o mesmo padrão opt-in já usado por `productivity-layout-dialog`: apenas um elemento de overlay imediatamente anterior a `.csv-reference-dialog` ou `.consultation-piece-dialog` recebe fundo claro/translúcido sem blur. O primitive compartilhado e overlays de outros modais permanecem com seus próprios estilos.

O detalhe limita a caixa desktop a 1020 × 710 pixels, com header e rodapé preservados e rolagem no conteúdo quando necessária. Em viewport estreito, adapta a caixa e mantém os mesmos dados e ações. O painel de roteiro usa sua altura natural; não estica para reproduzir o tamanho de um painel de desenho maior.

`PieceDrawingPreview` tem a prop opcional `compact`, desligada por padrão para outros consumidores. O detalhe compartilhado opta por ela: o esquema ou desenho fica ao lado da tabela de especificações sem repetir título, descrição, três medidas e programas no estado inicial. Origem, dimensões, observações, falha e retry ficam em “Notas e origem do desenho”. O aviso **DESENHO NÃO OFICIAL** continua visível quando há fallback. O desenho original permanece prioritário, e sua ampliação usa o mesmo caminho original. Não foram criados furos, usinagens, eventos, horários ou códigos.

As pills mantêm os nomes e categorias produzidos pelo classificador existente. A apresentação utiliza azul, violeta, âmbar e tons de revisão com contraste em claro/escuro; os ícones decorativos internos não ampliam as pills.

## Ações no host do Buscar

A composição do host é opt-in: `pieceActions` tem default baseado em `pieceDialogClassName`, usado pelo Buscar. O host legado de alertas mantém os seus botões, exportações e retorno, sem nova consulta de permissão de reposição.

- Rastreabilidade usa `canUserViewRoute(user, '/rastreabilidade')`, o código da peça validada e a rota existente. O clique fecha o host antes de seguir o link, incluindo quando a rota de destino já é a tela atual.
- Reposição exige visibilidade de `/reposicao` e resposta positiva do serviço existente `canRequestConsultationReplacements`. A RPC autoriza quem pode registrar produção ou gerenciar qualidade; não exige `manage_replacements`. Impor essa permissão administrativa no frontend excluiria operadores autorizados pelo contrato canônico.
- O envio usa `requestConsultationReplacements({sector, kind:'piece', targetId:piece.id, pieceIds:[piece.id], reason})`, somente após abrir a confirmação e confirmar um motivo. Nenhuma nova API ou SQL foi criada.
- A ação é limitada a peça física individual confirmada, snapshot aberto/atual, autorização disponível e ausência de operação em andamento. Duplo envio usa trava síncrona. Escape, clique externo e fechamento não abandonam a confirmação durante um envio.
- A identidade da ação inclui usuário, versão de permissão, setor, geração, alvo e peça. Respostas tardias de outra identidade não atualizam a interface atual. Depois de uma tentativa, as ações aguardam uma nova leitura canônica; uma falha de atualização mantém a necessidade de reconsulta.
- As exportações existentes continuam disponíveis para a peça selecionada, incluindo impressão direta do relatório por botão de ícone com nome acessível completo.

## Validação

`parity-before/` contém 10 ensaios aprovados antes do refinamento: oito contextos iniciais e dois do viewport exato 1020 × 716. A suíte original de desenho, com `compact` desligado, passou em seus seis testes antes da coordenação de CPU.

A validação final é registrada separadamente em `parity-validation/`, com capturas em `parity-after/`. O E2E mantém bloqueio de mutações de negócio e APIs interceptadas. O fluxo do Buscar abre a confirmação, verifica motivo obrigatório e volta sem enviar; os testes unitários usam mocks para conferir o contrato de envio, deduplicação e respostas tardias. Nenhum envio de reposição real faz parte da evidência visual.

A retomada sequencial das duas suítes de página pelo agente principal passou em **13/13 testes, 21,53 s, 1 worker**, sem alterar fonte, assertions ou timeouts. O log inicial com a suspensão temporal permanece em `parity-validation/focal-unit.log`; a retomada limpa está em `parity-validation/legacy-isolated.log`. Somando os 31 testes dos dois componentes aos 13 de página, os quatro arquivos focais têm **44 testes distintos aprovados**. O navegador final passou em **10/10 contextos**, com peça e host Buscar medidos em 1020 × 710 no desktop e os overlays sem blur.


Retomada CI do PR301: preservada a região acessível Orientação de embalagem na apresentação nova; identificados os grupos de códigos. Os testes validam cada campo e SVG exato em vez de contar textos no modal inteiro. Nenhuma alteração visual/CSS, guards ou timeouts. Suíte OrderConsultation24/24,1worker,21.26s. Log parity-validation/consultation-accessibility.txt.
