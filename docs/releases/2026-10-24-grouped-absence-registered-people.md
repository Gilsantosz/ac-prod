# Faltas agrupadas e colaboradores cadastrados por turno

O print de 21/10/2026, 1º turno, Jader, traz `Embalagem: 2 faltas —` seguido de `Osmani` e `Vanessa` em linhas separadas. Antes, cada linha era rejeitada e o total de duas faltas era comparado com zero pessoas reconhecidas.

A leitura aceita grupos com nomes na mesma linha ou nas seguintes, listas numeradas e separadores explícitos (barra, vírgula, ponto e vírgula ou conjunção em grupos com mais de uma pessoa). Cada nome vira uma ocorrência individual; célula, tipo, turno e metadados são preservados. O número de nomes precisa corresponder ao grupo e ao total do bloco. Nomes completos não são divididos em cada espaço. Faltas parciais continuam exigindo horas; afastamentos preservam suas datas.

## Busca de colaboradores

A análise usa a lista de pessoas devolvida pelo RPC autorizado `manual_daily_report_v1` para a data da mensagem e o setor ativo. A busca ocorre no turno informado: nome completo exato tem precedência, depois nome parcial no início do nome; a célula informada distingue homônimos. Uma correspondência única recebe nome completo, matrícula e IDs reais do cadastro. O servidor valida novamente a identidade ao salvar.

Na consulta somente de leitura ao cadastro real, Osmani e Vanessa foram encontrados no 1º turno, porém em células cadastrais diferentes da Embalagem informada no relatório. Por isso a célula de trabalho informada permanece no absenteísmo; o cadastro de RH não é alterado. A prévia exibe nome completo, matrícula, turno e a diferença de célula quando existir.

Mais de uma correspondência exige escolher o colaborador na prévia. Sem correspondência no turno, o sistema pede conferência e permite selecionar uma pessoa da lista autorizada daquele turno. IDs selecionados são conferidos novamente antes da escrita; identidade que saiu da lista não é trocada silenciosamente por outra com o mesmo nome. Dados de busca e opções da prévia não são gravados no relatório.

Registros existentes, outros turnos, supervisores, quantidades e afastamentos são preservados. O reenvio compara IDs e nomes, incluindo o nome original de uma correspondência única quando um registro antigo ainda não possui vínculo, para não criar outra ocorrência.

## Evidências

- O caso do print e suas variações foram reproduzidos como falha antes da correção. A fixture inclui somente o bloco e os metadados visíveis; nenhuma quantidade de produção foi inferida.
- 148 verificações locais em nove suítes: grupos, totais, tipos, datas, homônimos, turno incorreto, nomes completos e sobrenomes compostos, seleção, busca tardia após sair da página, registro por mensagem/imagem, concorrência e reenvio. O texto original permanece intacto durante a análise; o botão de registrar continua junto da análise.
- 40 verificações em PostgreSQL isolado com a função de salvamento equivalente à produção: nomes canônicos, IDs, matrícula, 1º turno e célula do relatório persistidos; afastamento e produção do 2º turno preservados; reenvio sem duplicar pessoas ou produção. Os IDs utilizados são sintéticos.
- ESLint dos arquivos alterados e sintaxe dos módulos aprovados. As verificações locais usam o setup isolado de DOM/limpeza já descrito nos releases anteriores. O workflow existente inclui a nova suíte de busca de pessoas.

Não há migração, nova permissão, mudança de cadastro de RH ou lançamento do exemplo na produção. A publicação é confirmada pelo build/commit e pelos módulos servidos pela Cloudflare. A falha anterior de infraestrutura do GitHub Actions e a indisponibilidade de Chromium local estão descritas nos releases anteriores; não são apresentadas como testes aprovados.
