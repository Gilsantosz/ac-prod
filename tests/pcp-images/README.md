# Desenhos PCP e importação

`node --test tests/pcp-images/*.test.mjs`

O cruzamento usa importação + nome exato da referência da coluna X, não somente o código de usinagem. Imagens e cadastro do lote são independentes e podem ser reenviados sem criar peças novamente.

O leitor B1 é determinístico para desenhos retangulares em preto e branco no padrão Promob das amostras. Considera as marcações próximas aos lados, exclui a legenda, compara a proporção com as duas medidas do CSV e trata desenhos girados. Sem marcação, contorno duvidoso, formato desconhecido ou dimensões conflitantes, a metragem permanece pendente. A conferência permite informar lados e orientação, inclusive confirmar zero. O servidor calcula os metros com as medidas das linhas originais, grava auditoria e atualiza `production_lot_items.edge_meters`; apontamentos históricos não são recalculados.

As etiquetas baixam o desenho privado por lote e o convertem em retângulos vetoriais que preservam os pixels pretos, incluindo furos e recortes. Não são curvas CAD reconstruídas. Cotas originais e medidas legíveis acompanham a imagem, sem escala. Na ausência/falha do desenho, permanece o esquema dimensional existente.

As fixtures compactadas contêm quatro BMPs de referência fornecidos pelo usuário, sem dados de clientes. Conferências locais adicionais cobriram os 12 BMPs e as 2.549 linhas do CSV: 11 imagens correspondentes a 19 peças; 10 desenhos com B1 em 18 peças; uma imagem sem correspondência e uma sem B1.

A falha de importação era causada por RLS do Storage exigindo admin/manager embora a conta possuísse `manage_pcp`. A criação do lote também precisava de uma RPC para que o vínculo de setor, gravado pelo trigger, fosse visível na leitura posterior. As migrações mantêm os guardas de setor e restringem o arquivo original ao proprietário. Testes SQL transacionais verificaram upload, criação, confirmação completa, associação de imagem, 0,42 m para a peça girada de 210 × 540 mm, zero conferido e negação de acesso sem permissão. Todos terminaram em ROLLBACK.
