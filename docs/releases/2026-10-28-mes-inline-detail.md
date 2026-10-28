# Detalhamento completo dentro dos alertas MES

O botão **Detalhamento completo** abre um modal na página de alertas. O modal resumido continua montado por baixo; fechar o detalhamento completo retorna a ele sem alterar URL, filtros ou posição da lista. Escape fecha somente a camada superior. Abrir outro alerta, trocar usuário, versão de permissões ou setor descarta o detalhe anterior.

`ConsultationPieceDetailContent` reúne o conteúdo visual validado que antes ficava dentro de `OrderConsultation`. Ambas as páginas reutilizam identificação, desenho, medidas, material, códigos, roteiro e classificação. A consulta mantém seus controles de exportação, reposição e referências documentadas.

O host MES é carregado sob demanda e consulta `loadOrderConsultation` somente depois do clique. Mantém a autorização canônica e valida snapshot, alvo, setor e pedido. A consulta é cancelada ao fechar ou mudar de escopo. Grupos mostram até 50 registros por página, incluem reposições e permitem escolher cada peça sem navegar. PDF e etiqueta da peça reutilizam os exportadores canônicos com seleção exata e bloqueio de envio duplicado. O detalhamento resumido mantém suas ações existentes.

Os testes cobrem rota preservada, retorno ao modal original, troca de contexto, cancelamento, erros e nova tentativa, grupos paginados, exportação e regressão da consulta de lotes e pedidos. O ajuste é somente de frontend; não altera o banco, a ingestão nem a rotina de atualização dos alertas.
