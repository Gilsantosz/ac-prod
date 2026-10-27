# Pesquisa de peças por medidas, descrição e foto

As duas consultas aceitam medidas completas ou parciais, separadores x/×/espaços, unidade mm e decimais com ponto ou vírgula na mesma referência: `500x150.75x150,75mm`.

Durante a digitação, o último número ainda aberto funciona como prefixo. Assim, `500x150` encontra `500 × 150,75`. Os números anteriores continuam exatos; acrescentar `mm` fecha a referência. A sequência original do CSV tem prioridade, inclusive quando contém quatro dimensões. Paginação, PDF e seleção de etiquetas usam os filtros da consulta inteira.

O campo de descrição aceita termos parciais sem distinguir maiúsculas e acentos. `painel` e `pra inf dir` podem ser usados sozinhos ou junto das medidas. No celular, a pesquisa atualiza após 400 ms sem digitação, com cancelamento de solicitações anteriores e preservação do foco do campo.

O botão “Buscar medidas por foto” lê números escritos ou impressos usando o OCR local existente. O usuário pode corrigir o texto e escolher uma sequência antes da pesquisa. A fotografia de uma peça sem medidas legíveis não determina suas dimensões físicas.

Migração: `20261027003421_mobile_progressive_measure_search.sql`, com rollback protegido pela versão da função. A RPC conserva SECURITY INVOKER, RLS por setor e a identificação literal dos códigos. Nenhum registro produtivo ou política foi alterado. Verificação após aplicação: hash `981ca7f0ab2cf9aa1795535a2459d09c`, acesso anônimo aos auxiliares negado e nenhum novo aviso de segurança em relação ao diagnóstico anterior.

Validação: 152 testes da aplicação; 53 verificações isoladas do banco, incluindo paridade da gramática, respostas anteriores, isolamento por setor/célula, paginação, rollback e reaplicação. A consulta de desempenho somente de leitura no banco real levou aproximadamente 519 ms; esse resultado não representa teste de carga. A interface de reconhecimento foi validada com saída OCR controlada, sem teste de câmera em aparelho físico.
