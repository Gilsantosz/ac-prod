# Reconhecimento do relatório completo de produção

O relatório de 19/10/2026 do 1º turno, supervisor Ricardo, falhava porque totais de seções eram interpretados como o total da última máquina, sobras sem nome completo ficavam sem destino e a seção Seccionadora - Leroy não era reconhecida. O importador também descartava lotes do ATR e ocorrências de absenteísmo.

A importação agora distingue totais de seções e totais de uma máquina por turno. As sobras são vinculadas à seccionadora anterior e continuam como detalhe, sem inflar produção. Leroy, Nanxing em seções diferentes e os equipamentos do ATR têm destinos separados. Os lotes do ATR, observações e padrão da Linha Evidência são reconhecidos.

As ausências são reconhecidas individualmente com nome, célula, tipo, turno e datas explícitas. A prévia permite conferir ou desmarcar cada ausência. Primeiro nome não é usado para presumir um vínculo com um colaborador cadastrado. Quando o motivo não consta na mensagem, o registro informa expressamente que o motivo não foi informado. Faltas parciais exigem horas; turnos ambíguos e divergências nos totais pedem conferência.

A importação automática continua preenchendo apenas campos vazios por data/item/turno. Valores já salvos, inclusive zero, supervisores históricos e ausências existentes são preservados. O reenvio do consolidado importa apenas o turno faltante; um segundo reenvio não gera escrita. Lotes e demais textos já salvos são preservados.

## Verificação

- Fixture com o texto integral fornecido pelo operador, 20 quantidades, três ausências e lotes 15937 / 15940.
- Totais verificados: coladeira 3.033 m, seccionadora 136 chapas, Leroy 126 chapas, usinagem 1.244 peças; 35 chapas de sobra fora do total produzido.
- Testes de reconhecimento, revisão na tela, datas, unidades, negativos, ambiguidade de máquinas, totais divergentes, turnos consolidados, reenvio e preservação dos demais campos.
- Teste PostgreSQL isolado com a função real de gravação: persistência das ausências e lotes, totais, ausência de dupla contagem e segundo turno; sem conexão ou escrita na produção.
- CI passa a executar os novos cenários e o teste do banco isolado.

Nenhuma migração ou mudança de permissão foi necessária. Os testes de imagem usam o texto retornado pelo leitor; o OCR local não foi alterado nesta correção.
