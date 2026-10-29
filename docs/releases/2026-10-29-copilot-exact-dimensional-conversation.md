# Copilot: medidas no contexto e respostas com composição comprovada

## Falha reproduzida

Depois de `pedido 149567`, a mensagem `medida 2600x120` repetia a ausência do pedido sem explicar que o filtro não tinha sido aplicado. O serviço local resolvia somente identificadores e oferecia um enlace; não carregava nem filtrava a composição. No sentido inverso, o histórico descartava medidas sem alvo. A busca progressiva da tela também podia interpretar `120` como prefixo de `1200`, comportamento inadequado para uma medida completa enviada no chat.

## Comportamento corrigido

- Medida antes ou depois do pedido produz a mesma consulta. Dimensões completas são normalizadas e fechadas com `mm`, mantendo comparação exata também ao abrir a página.
- O histórico anterior de mensagens do usuário chega aos três pontos de entrada da IA. Um assunto diferente ou nova busca explícita encerra o contexto anterior; números escritos pelo assistente não definem o alvo.
- O Copilot resolve o alvo autorizado e usa a composição canônica da Consulta de Lotes e Pedidos. Retorna o filtro aplicado, quantidade comprovada, registros correspondentes, descrição, rastreabilidade, medidas, material, situação e etapas pendentes registradas. Não atribui uma célula sem evidência.
- Código semelhante ou vínculo ambíguo exige escolha. Ausência do pedido, ausência de peças correspondentes, produção encerrada, detalhe arquivado e falha de leitura têm respostas diferentes. Nenhum erro de acesso ou leitura vira quantidade zero.
- Uma medida inválida ou negação de filtro sem interpretação comprovada pede esclarecimento antes de ler a composição. O Copilot não descarta silenciosamente a medida nem aplica a situação oposta à solicitada.
- Faltantes do CSV dependem da conciliação persistida; pendência de roteiro não é usada como total do arquivo.
- A composição usa a mesma raiz de cache e invalidação da página, com assinatura de autorização e prazo curto. Refinamentos da conversa reutilizam a leitura; a cache da página sem assinatura não substitui uma nova leitura autorizada. Cancelar o chat interrompe sua espera e preserva GET compartilhado com outros observadores. Identificadores também distinguem revisões de autorização. Conta, setor, geração e permissões delimitam conversa e resultados atrasados.

As respostas específicas de consulta não usam inferência nem carregam um panorama global de indicadores. Não há alteração de esquema, RLS, permissões, encerramentos ou dados de produção neste release.

## Conferência com os dados reais

A investigação somente leitura não encontrou `149567` nos quatro aliases de pedidos, nem nos vínculos de lotes, peças e cargas. A mesma busca sob `authenticated`, com o perfil de Gil e o setor LSM, confirmou permissão de consulta e zero pedidos correspondentes.

A medida `2600 × 120 mm` possui quatro registros autorizados em outro pedido, `146740`, lote geral `15954`, já encerrado. O filtro canônico real confirmou quatro peças, sendo três de espessura 18 e uma de 6. Essas peças não foram vinculadas ao pedido inexistente, e o encerramento foi preservado. A descrição registrada contém quatro dimensões, enquanto os eixos físicos podem estar rotacionados; a regra de medidas já validada na consulta continua prioritária.

Os testes de regressão incluem as duas ordens de mensagens, comparação exata com 120/1200, quatro dimensões, descrição combinada, ambiguidades, produção encerrada, cobertura incompleta, troca de conta/setor, limpeza da conversa, cancelamento e reutilização de leituras. O Worker também verifica que esses pedidos não caem no modelo nem inventam resultados a partir do histórico do assistente.
