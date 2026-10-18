# Consulta focada nos faltantes do CSV

Ao abrir um lote geral com conciliação acessível, a consulta passa a usar **Faltantes do CSV** como visualização inicial. Os cards gerais, categorias de produtos, tabela de peças, seleção, relatório e etiquetas usam o mesmo conjunto completo de IDs associados ao arquivo. **Mostrar na consulta → Lote completo** permite retornar deliberadamente à composição integral. Uma lista vazia de faltantes continua vazia; não reabre automaticamente as peças do complemento.

A leitura protegida `get_external_packaging_v1` agora retorna `selection` com os IDs de todos os faltantes, as raízes originais e os metadados do arquivo. Isso independe das páginas de 100 associações detalhadas. O cliente valida integridade, quantidade, unicidade e escopo e preserva as referências do snapshot autorizado. Dados parciais ou inválidos bloqueiam a exportação dessa lista.

O painel de associações e a tabela de produtos mostram inicialmente três resultados. **Ver mais faltantes / Ver mais produtos** expande a respectiva lista; **Recolher** volta ao começo. A expansão não limita os cards nem a seleção: **Selecionar todos do filtro** inclui também as peças recolhidas ou presentes em outras páginas. Nenhuma página de impressão é descartada silenciosamente; o limite de etiquetas continua explícito em 200 por PDF.

O botão principal **Atualizar** reconfere a composição e o arquivo de faltantes antes de liberar a exportação. A troca de setor, lote, arquivo, estado ou conjunto de IDs invalida a seleção anterior. Um refresh de leitura não desmonta o painel nem interrompe uma sequência de aplicação confirmada; o progresso local de uma prévia antiga deixa de ocultar uma nova prévia persistida.

A prévia fica identificada como **baixas ainda não aplicadas** e não é apresentada como arquivo confirmado. Perfis somente de consulta continuam vendo apenas a conciliação aceita; a prévia privada conserva a restrição ao autor. Não foram concedidas novas permissões ou alteradas decisões de produção.

A migração `20261018050929_external_packaging_missing_selection` acrescenta apenas o retorno da leitura, preserva a ACL e exige o hash de origem esperado. O rollback restaura a forma anterior da leitura sem apagar CSV, decisões ou evidências e recusa sobrescrever uma versão futura.

Etiquetas mantêm a medida **105 × 90 mm, horizontal por padrão**, com uma etiqueta por página PDF em tamanho físico. A documentação de impressão está em [Etiquetas e Zebra](2026-10-18-zebra-label-print-feed.md). Os equipamentos informados são GC420, ZD230, ZD220 e leitor DS22, em Windows; o usuário confirmou que o rolo fica horizontal. O perfil largo é o padrão para esse uso. A alternativa avançada para outro sentido de alimentação não é necessária nessas impressoras configuradas para a etiqueta horizontal.

Validação: integração de cards, seleção e exportação com sete faltantes, 155 faltantes além da primeira página, resultado vazio, arquivo substituído, troca de escopo, lista incompleta, expansão/recolhimento e impressão sequencial. O harness PostgreSQL isolado cobre 384 verificações, incluindo privacidade, 155 IDs entre páginas de 100/55/0, ausência de escritas e reversão guardada. A validação física de impressão depende do driver e do papel cadastrados no computador Windows e não foi presumida a partir dos testes de PDF.
