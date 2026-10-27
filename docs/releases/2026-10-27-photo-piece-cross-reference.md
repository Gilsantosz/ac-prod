# Consulta da peça a partir da fotografia da etiqueta

O leitor reconhece ID.ERP como rastreabilidade e os campos cliente, ambiente, peça, material/Mat./Met., medidas, lote e pedido. Pequenos erros de OCR no título do campo são tratados sem corrigir, completar ou trocar caracteres dos valores e identificadores. Texto legível sem título também pode ser consultado como referência textual. As medidas da chapa no campo Material não são usadas como dimensões da peça.

A consulta tenta primeiro o identificador explícito e, quando não há resultado, cruza as referências parciais disponíveis. Há no máximo quatro consultas limitadas e canceláveis, dentro do prazo existente de 12 segundos. A busca parcial mantém candidatos para conferência e a paginação continua com os filtros que encontraram o resultado. Uma descrição ou medida coincidente não se transforma em identificação física exata.

O OCR continua local. Uma falha de inicialização ou do núcleo otimizado provoca uma única tentativa com o núcleo portátil e sem cache. As tentativas possuem seus próprios buffers e respeitam o cancelamento; a câmera e os recursos são liberados ao fechar a leitura. Nenhuma foto é enviada a um serviço de reconhecimento externo.

Foi removido o controle separado “Buscar peça por medidas neste lote ou pedido”. A consulta mantém um único campo de busca por descrição ou medidas, com atualização durante a digitação. Os termos podem ser combinados, por exemplo `pra inf dir 500x150.75x150,75mm`. A opção de foto no celular permanece.

Validação: 167 testes da aplicação e 57 verificações isoladas de banco. A imagem enviada foi processada com Tesseract 7 real e o protocolo do worker, identificando o ERP `10127422` e os campos legíveis. A existência desse ERP e a correspondência das medidas foram confirmadas no banco. O teste de reconhecimento foi executado localmente, sem câmera física ou navegador móvel; os fluxos de interface e recuperação foram testados separadamente.

Migração aplicada: `20261027014400_mobile_photo_environment_search.sql`, com rollback protegido. A RPC mantém SECURITY INVOKER e as mesmas permissões e políticas de setor/célula. Hash após aplicação: `7eb5888765493dad0d5413c08ebd0e13`. O diagnóstico de segurança permaneceu sem novos avisos.
