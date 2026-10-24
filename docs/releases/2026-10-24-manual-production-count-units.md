# Unidades do relatório de produção reconhecido

Corrige o bloqueio mostrado em `Capas fechadas: 15 un`: o texto já era reconhecido, mas a validação comparava a unidade genérica `un` com a categoria interna `covers` e rejeitava o registro. Agora uma contagem genérica utiliza a categoria do item identificado: 15 unidades de Capas fechadas são 15 capas, e a gravação mantém `covers`, o produto e a célula corretos.

São aceitas abreviações comuns (`un`, `un.`, `und`, `und.`, `unid.`, `unidades`) e abreviações de metros (`m`, `mt`, `mts.`). A quantidade pode estar na linha seguinte ao nome de um item identificado. A equivalência de contagem se aplica apenas a itens contáveis; não transforma unidades em metros, não troca chapas por peças e não aceita produtos fracionados. Nenhum valor é convertido por um fator presumido.

O fluxo continua preenchendo somente os itens/turnos faltantes na data da fonte. Quantidades já lançadas, supervisores históricos e os demais turnos são preservados; reenviar o consolidado não cria outra gravação. Nenhuma migração, reclassificação de unidades do banco ou lançamento real da imagem de exemplo foi necessário.

Validação cobre o caso de 15 capas informado pelo usuário, abreviações, produto e quantidade em linhas separadas, medidas incompatíveis, quantidades fracionadas, o painel completo com leitura de imagem, relatório de dois turnos e reenvio sem gravação duplicada. A jornada de OCR local do navegador também inclui `Capas fechadas: 15 un`.
