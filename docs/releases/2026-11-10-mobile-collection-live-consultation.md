# Coleta móvel e atualização da consulta — 10/11/2026

O aviso de etapas produtivas puladas usava cartões horizontais e rolava junto
com as ações. A animação de entrada também substituía temporariamente a
transformação que centraliza a janela. Em celulares, isso cortava o conteúdo
e dificultava voltar à coleta.

O aviso agora limita sua altura à área visível, mantém as ações acessíveis e
rola somente o conteúdo. As etapas ficam em coluna nas telas estreitas; os
textos longos quebram linha e os botões têm ao menos 44 px. A abertura é
imediata, sem deslocamento por animação. O painel continua mostrando a captura
pendente; o toast provisório e o aviso duplicado de bloqueio deixam de cobrir
o diálogo. A decisão do servidor e o bloqueio da produção permanecem intactos.

Na consulta, uma mudança de revisão era tratada como indisponibilidade dos
controles e limpava a seleção. A atualização automática agora mantém a página
confirmada interativa até receber o resumo e a página novos juntos. Os mesmos
elementos exibem os contadores e a situação atualizados. Seleções pertencem ao
filtro; peças visíveis que deixam o filtro são removidas da seleção. Trocar
lote, setor, arquivo ou filtro ainda limpa a seleção.

Documentos e reposições continuam vinculados à revisão exata: a leitura
explícita valida a revisão no servidor, e respostas de ações iniciadas numa
revisão anterior são descartadas. Falha de atualização permanece visível e
permite tentar novamente; uma revisão rejeitada não fica silenciosamente
exibida para sempre. O indicador de atualização da página é usado apenas na
atualização solicitada pelo usuário.

## Validação

- 77 testes de componente, consulta, scanner e regras do aviso.
- 72 verificações de consulta, permissões, filtros e documentos.
- Navegador com backend interceptado: atualização automática atrasada em
  1280 e 390 px, sem recriar as linhas, mover a lista ou piscar a seleção;
  situação atualizada, filtro preservado e contagem de faltantes reduzida.
- Aviso de bloqueio em 320×568, 390×844 e 844×390: limites da janela,
  rolagem interna, ações fixas, toque de 44 px, Enter do scanner sem fechar
  o aviso, ausência de toast sobreposto e retorno à coleta sem registrar baixa.
- Fluxo de coleta aprovada, repetida, bloqueada e reprovação com dados sintéticos.
- Lint, verificação de tipos e build de produção.

Não há migração de banco neste release. A publicação usa o workflow existente
e seus gates. A reversão da interface pode usar o commit anterior
`233f1e5195c69573d4eb8680e427d01de2c243bf`; as correções de senha e leitura
atômica já aplicadas no Supabase continuam compatíveis.
