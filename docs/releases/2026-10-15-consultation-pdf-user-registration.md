# Consulta de pedidos em PDF e validação do cadastro

## Comportamento entregue

Em Consulta de Lotes e Pedidos, **Baixar PDF** e **Imprimir PDF** usam o
cabeçalho, logomarca, cores e rodapé institucionais compartilhados pelos
relatórios do sistema. O documento A4 horizontal inclui o setor, lote/pedido,
composição, categoria, situação e horário da consulta.

Tela e PDF compartilham o mesmo predicado de filtros. O PDF contém todos os
registros filtrados, independentemente da página atual da tabela. Não mistura
originais e reposições, preserva zeros dos pedidos e códigos de rastreabilidade,
destaca o pedido e quebra textos longos, inclusive entre páginas. Resultados
vazios são informados. Quantidades inválidas não são inventadas. O limite
compartilhado de 5.000 registros por PDF é respeitado, com erro explícito e
orientação para restringir filtros; nunca há truncamento silencioso.

Geração duplicada fica bloqueada. Mudança de setor, geração do contexto ou
logout impede a entrega do arquivo pendente. A impressão reserva o visualizador
no clique; bloqueio/fechamento dessa janela resulta em download com orientação.

No cadastro, HTTP 422 deixou de ser considerado prova de e-mail duplicado.
`weak_password` e a classe `AuthWeakPasswordError` retornam orientação em
português, sem procurar ou alterar contas existentes. A compatibilidade com
respostas antigas sem código reconhece somente mensagens específicas.
Duplicidades confirmadas são procuradas com paginação. Erro de consulta retorna
indisponibilidade. A reconciliação exige administrador e não sobrescreve perfil
vinculado nem conta bloqueada. Consultas de perfil tratam o e-mail como literal.

## Evidências e limites

- A reprodução em produção encontrou e-mail sem conta/perfil e rejeição de
  senha fraca, seguida pelo falso erro de duplicidade. Nenhuma senha real foi
  lida, armazenada ou trocada nesta tarefa.
- A função `admin-users` foi publicada como versão 15, ACTIVE, com JWT exigido
  e conferência de igualdade de todos os seis arquivos do pacote implantado.
  A chamada sem autorização recebeu HTTP 401.
- Doze testes executam o handler TypeScript real com dependências controladas:
  senha fraca, outros erros 422, criação válida, duplicidade além da primeira
  página, falha do Auth, bloqueios e hierarquia de autorização.
- O navegador gerou PDFs reais de 53 registros e de 3 registros após selecionar
  o filtro dimensional. A extração do arquivo confirmou todos os códigos,
  preservação dos zeros, filtros, marca e exclusão dos registros fora do filtro.
  O documento filtrado foi renderizado e conferido visualmente.
- A verificação adicional de banimento substituiu somente um timestamp infinito
  incompatível com a leitura do Auth por uma data finita no ano 9999. A conta
  administrativa previamente inativa permaneceu bloqueada; todos os demais
  atributos da autenticação permaneceram iguais. A leitura REST privilegiada
  dessa lista não foi exercitada por ausência de sessão disponível para esse
  propósito; a verificação foi feita no estado do banco e nos testes do handler.

O usuário precisa escolher e enviar outra senha no formulário para concluir
seu cadastro. Estas verificações funcionais não retomam os ensaios de carga e
não constituem nova homologação de capacidade.
