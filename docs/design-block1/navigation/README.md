# Dashboard MES visível no frontend

A orientação explícita de páginas novas foi aplicada ao dashboard deste bloco. A rota já existia, mas era tratada no catálogo como alias da central; agora é uma página canônica visível no menu Operação e nos atalhos, com o rótulo Dashboard MES. A central Alertas MES continua disponível. A mesma permissão view_mes_alerts protege as duas páginas.

81 testes de catálogo/menu passaram. O percurso Chromium abriu o link real, verificou o título da página, a URL e o destaque exclusivo no menu, com APIs sintéticas, sem escritas de negócio. A captura mostra o menu aberto e a página acessada. Nenhum módulo em espera fora do escopo deste bloco foi ativado.
