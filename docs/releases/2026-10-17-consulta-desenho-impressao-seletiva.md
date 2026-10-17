# Desenho no detalhe e impressão seletiva

## Escopo

A Consulta de Lotes e Pedidos passa a apresentar, no modal de detalhes, o desenho vinculado à peça no PCP, com comprimento, largura e espessura cadastrados. A origem é resolvida pelo lote de importação e pela rastreabilidade da peça; um programa de usinagem compartilhado não é usado como chave única.

Na ausência de desenho disponível, a visualização mostra um esquema dimensional proporcional explicitamente identificado, sem inventar furos, recortes ou usinagens. A leitura assíncrona de imagens não bloqueia os demais detalhes. Uma resposta atrasada de outra peça é descartada. O SVG é construído somente com coordenadas numéricas verificadas, não com markup recebido do arquivo.

O modal oferece Imprimir etiqueta, Relatório PDF da peça e Imprimir relatório da peça. Essas ações usam somente o ID visualizado, independentemente da seleção marcada na tabela.

A lista oferece seleção individual, seleção da página, seleção de todos os itens do filtro, contador e limpeza. Seleções não consecutivas persistem entre páginas da mesma consulta. Trocar alvo, setor/geração ou filtros limpa a seleção; atualizar a consulta remove IDs que deixaram de estar disponíveis.

## Formatos e controles preservados

- Etiquetas: 100 mm de largura por 80 mm de altura, uma por página, códigos vetoriais, até 200 registros por PDF. A quantidade cadastrada continua impressa na etiqueta; não se multiplica automaticamente o número de cópias.
- Relatório: A4 vertical, reutilizando o gerador e layout existentes. Relatórios de seleção identificam que contêm somente os itens escolhidos.
- Pedido, lote, material/cor, medidas e códigos de usinagem/rastreabilidade continuam provenientes dos mesmos campos e fontes.
- Nenhuma seleção vazia, inválida ou acima do limite de etiquetas é convertida silenciosamente em impressão de todo o lote ou em lista truncada.
- O gerador revalida o contexto do setor antes do download/impressão. Impressão de reposições permanece no fluxo auditado existente, com controle da via e motivo; relatório de reposição permanece disponível.
- Nenhuma migração, mudança de RLS/permissões, baixa produtiva, importação real ou alteração do cadastro foi necessária.

## Validação executada

No commit `cca5836886e5069d3e0f9571bdbb7255a6f3e271`, o Cloudflare Workers Build `e0307784-93c5-43f7-8e32-3c752372c6e4` executou e aprovou:

```sh
npm run lint
npm run typecheck
npm run test:unit -- --maxWorkers=2
vite build
```

Resultado: **288 arquivos de teste aprovados; 2.126 testes aprovados**. Inclui os 7 novos testes React em `src/pages/OrderConsultation.documents.test.jsx`, 19 testes existentes da consulta, 7 da consulta de lotes em andamento e as suítes dos exportadores de etiquetas e relatórios. Os testes de interface e de I/O usam dependências simuladas; não são homologação do navegador autenticado nem teste físico na Zebra.

A configuração temporária do comando `build` foi restaurada ao blob original do `package.json` após essa execução. O código da aplicação e os testes permanecem iguais aos validados; o comando global do Cloudflare e as configurações de produção não foram modificados para executar a validação. Uma tentativa anterior de build com `seed_repo` falhou ao clonar e não executou testes; ela não é usada como evidência de aprovação.

## Conferência operacional

Na Consulta de Lotes e Pedidos, abrir uma peça que possua desenho PCP e conferir a identificação, a origem e as três dimensões. Em outra peça sem desenho, conferir o aviso de esquema dimensional. Selecionar itens em duas páginas e confirmar que o PDF contém apenas esses registros. No modal de uma peça diferente, confirmar que a impressão individual não inclui os itens previamente marcados.

Para a Zebra, abrir o PDF de etiquetas e imprimir em Tamanho real / 100%, papel 100 × 80 mm. A verificação física de legibilidade dos códigos e a conferência visual no navegador autenticado continuam sendo validações operacionais separadas da suíte automatizada.

## Reversão

Reverter o commit de integração deste PR, preservando eventuais mudanças posteriores. Não há migração de banco a reverter; o formato e os geradores anteriores não foram alterados.
