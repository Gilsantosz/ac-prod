> Histórico: dimensões e duração da URL desta versão foram substituídas por [Etiquetas 105 × 90 mm e sentido do papel](2026-10-18-zebra-label-print-feed.md).

# Imprimir etiquetas abre o PDF

Na Consulta de Lotes e Pedidos, **Imprimir etiquetas** passa a abrir o PDF em nova aba. O usuário imprime pelo visualizador de PDF; a aplicação não chama mais o diálogo de impressão de uma página HTML/SVG. **Baixar etiquetas** mantém o download.

Ambas as ações usam `createPieceLabelsPdf`: uma página horizontal de 100 × 80 mm (10 × 8 cm) por registro, com `PrintScaling: None` e `PickTrayByPDFSize: true`. O desenho, os dados, os códigos de barras e a seleção do intervalo permanecem no gerador existente.

A aba é aberta durante o clique e só recebe o PDF depois da leitura das origens, da validação de todas as etiquetas e da última conferência do contexto do setor. Bloqueio de pop-up, fechamento da aba e falhas não causam download de fallback. Falhas fecham a aba reservada; falha ao navegar também libera a URL do PDF. A URL da navegação concluída é liberada após um minuto, como no relatório PDF da consulta.

Validação: 26 testes de modelo, apresentação e exportação passaram, incluindo página PDF exata, tipo `application/pdf`, abertura síncrona da aba, navegação para o PDF, ausência de impressão HTML, falhas de origem/navegação, fechamento durante geração e troca de setor. A sintaxe JSX da página e de seu teste foi verificada. A mensagem da interface orienta abrir Imprimir no PDF, papel 10 × 8 cm e Tamanho real / 100%.

A impressão física na Zebra depende da seleção de papel e escala no computador e continua pendente de confirmação do usuário.
