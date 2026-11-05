# Peças, montagem 3D e guia mobile

Acesse uma peça em Consulta de Lotes e Pedidos e abra Detalhes. A alternância Detalhes / 3D usa o mesmo modal e mantém ações, desenho original, códigos de barras e seleção. O renderizador Three.js 0.171.0 é baixado ao abrir o 3D e liberado ao voltar ou fechar. O leitor funciona por eventos, sem animação contínua ou consulta por quadro.

O guia interno está disponível pelo botão Guia de montagem na Consulta pelo celular. A rota `/consulta-mobile/guia` respeita a permissão de consulta e o setor ativo, sem barra administrativa. A rota externa `/guia-montagem` exige um link autorizado. O token fica no fragmento da URL e o servidor verifica acesso, validade, versão e revogação em cada leitura. O link expira após sete dias. O guia revalida em até 30 segundos enquanto está aberto.

## Origem da geometria

O arquivo fornecido foi lido localmente e conferido pelo SHA-256. A auditoria sanitizada está em source-audit.json. O parser existente mantém 2.560 registros, 2.365 etiquetas físicas e 195 identidades internas sem etiqueta. O importador atual fixa quantidade 1 por ocorrência. A auditoria não reimporta dados em produção.

Para PCP, F e G são guardadas pelo importador como width e height. A visualização conserva esses eixos. No exemplo físico informado, o banco contém length=900, width=890, height=900 e thickness=25. O 3D usa 890 × 900 × 25 mm, sem corrigir o cadastro histórico. Para outras origens usa length × width × thickness.

O guia externo normaliza F/G para comprimento/largura antes de remover os identificadores internos de importação. Assim, a projeção autorizada conserva os mesmos eixos da montagem interna. O botão de detalhes acompanha a ocorrência selecionada no modelo.

As peças são caixas simplificadas pelas medidas, com material aproximado e aviso. Furos, rasgos, recortes e bordas não são inferidos. P/Q continuam sendo programas. N não identifica uma ocorrência física. AF e os demais campos sem semântica comprovada não são usados para formar módulos. Os desenhos originais permanecem protegidos pelo mecanismo existente.

Não há fonte comprovada de coordenadas de montagem no arquivo fornecido. Uma montagem fiel exige composição por ocorrência e posições/orientações fornecidas por projeto estruturado ou medição conferida. Nenhum móvel demonstrativo foi vinculado aos dados reais.

## Cadastrar e validar

Um responsável com edição do PCP e consulta autorizada abre 3D e Cadastrar / importar e validar montagem. Informa nome, ambiente autorizado e origem. Adiciona ocorrências pela busca existente, ou importa composição JSON. Cada peça usa seu UUID de produção. A composição aceita de 1 a 300 ocorrências individuais do mesmo pedido e setor. Um UUID não pode pertencer a dois módulos.

O sistema de coordenadas usa milímetros, eixo X à direita, Y acima e Z em direção ao observador frontal. A posição é o centro da peça. Rotações XYZ são graus. A localização textual é cadastrada pelo responsável, por exemplo lado direito olhando de frente. O arquivo JSON aceita name, environment, source e parts. Cada entrada parts contém piece_id, position com três números, rotation com três números e location. Exportar composição JSON fornece o formato reutilizável.

Salvar cria uma versão em rascunho. Conferir e usar Validar versão salva registra o responsável e a data. Somente a versão validada habilita Montada, Explodida, localização no guia e geração do acesso externo. A explosão altera apenas a exibição. Edições invalidam a validação anterior e os links da versão anterior. Mudanças de medidas, identidade ou escopo também bloqueiam o guia. Revogar acessos invalida todos os links daquele módulo.

O guia externo expõe a composição autorizada, identificação física quando existente, medidas, material e localização. Não fornece cliente, código de programa, relatórios ou ações de produção. Conhecer uma etiqueta sem o link autorizado não abre o guia. O modal individual continua disponível quando a montagem estiver ausente ou sem validação.

## Verificações

- Testes de modelo, identidades e parser, incluindo fixture sanitizada com as propriedades do arquivo real.
- Testes existentes de desenho original e etiquetas.
- Nove cenários Chromium cobrem desktop, 390/360 px, claro/escuro, retorno aos detalhes, três ciclos de montagem/desmontagem, ausência de WebGL e guia externo responsivo. As capturas nesta pasta usam dados sintéticos.
- O ensaio SQL em supabase/tests/piece_assembly_guides_rollback.sql verifica persistência, origem, validação, revogação, isolamento por setor, ausência de dados internos na projeção externa, edição concorrente e invalidação por geometria. Ele termina em ROLLBACK e deve ser executado somente em homologação.
- capacity-test-100.json registra 100 chegadas HTTP simultâneas ao novo leitor. Resultado observado de zero erros e p95 de 1.157 ms. O módulo tem uma peça sintética. O ensaio não representa 100 navegadores completos nem carga sustentada com uploads. Os dados sintéticos persistidos para o ensaio foram removidos ao final.
- Build e orçamento de carregamento passaram. O pacote Three.js fica fora dos módulos iniciais.

As três referências visuais 3D citadas no roteiro não acompanharam o texto recebido. A implementação usa os componentes, os temas e a linguagem visual atuais do LeoFlow.

## Implantação e reversão

A migration versionada 20261105120000_piece_assembly_guides.sql instala as tabelas privadas e funções. Ela foi exercitada em capacity-test e aplicada no projeto de produção ac-prod. Não cria infraestrutura. O frontend segue os checks do repositório e os gates de SHA da Cloudflare. A publicação só é comprovada quando build-info.json servir o SHA do merge. Consulte o PR e a entrega da alteração para a prova final.

Para reverter o frontend, reverta o commit do recurso pelo mesmo fluxo GitHub/Cloudflare. Os dados privados de montagem podem ser preservados. Para desativar imediatamente o compartilhamento, revogue EXECUTE de public.assembly_guide_v1(text,text) para anon e authenticated ou revogue os links no editor. Não exclua tabelas de produção ou registros de montagem como parte de uma reversão de interface.

Documentação consultada do Three.js e do Supabase, incluindo os controles da versão instalada e o tratamento de funções com privilégios elevados. [OrbitControls r171](https://github.com/mrdoob/three.js/blob/r171/examples/jsm/controls/OrbitControls.js) · [Database Functions](https://supabase.com/docs/guides/database/functions)

A análise de segurança do Supabase sinaliza RLS sem políticas nas quatro tabelas privadas e execução SECURITY DEFINER no leitor público. São limites explícitos desta implementação. As tabelas não concedem acesso direto a anon/authenticated e só são alcançadas pelas funções com verificações de escopo. O leitor externo é SECURITY DEFINER para conferir o token e devolver a projeção mínima sem conceder USAGE no schema privado a anon. Os ensaios de revogação, escopo e privilégios verificam esse limite. [Privilégios de funções](https://supabase.com/docs/guides/database/functions#security-definer-vs-invoker)
