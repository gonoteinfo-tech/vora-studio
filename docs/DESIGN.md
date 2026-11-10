# VORA — design do produto e da operação

Objetivo: um sistema novo de operações de vídeo para VPS, com interface em português, segurança por usuário e pipeline que não mantém filas ocupadas aguardando provedores externos.

Decisões de implementação: React com Vite para o painel; Node.js 24/Fastify para API e workers; PostgreSQL 17 para dados, sessões e fila transacional. Sem Redis obrigatório. FFmpeg e yt-dlp executam em processos filhos com tempo e concorrência limitados. Original, artefato processado e publicação têm identidades distintas.

Alternativas avaliadas: SQLite é simples para um único servidor, mas não serve ao objetivo de múltiplos workers com escrita concorrente. PostgreSQL com Redis/BullMQ é viável, porém adiciona uma dependência operacional. PostgreSQL com jobs curtos, SKIP LOCKED e leases permite escalar workers sem essa dependência. A escolha é do implementador.

Visual: VORA, marca própria; sidebar grafite escuro, superfícies brancas, fundo cinza azulado e azul elétrico nas ações principais. Inter Variable, corpo de 16 px, descrições de 14–15 px, navegação de 16 px e títulos de 29–48 px; cores de texto escuras e cartões com mais espaço para leitura. Sidebar fixa, dashboard com visão resumida, biblioteca de vídeos, pipeline, calendário, fontes e configurações. Responsivo e operável por teclado.

Pipeline: discover → collect → download → caption → process → upload → publish → verify. Quatro classes de recursos: descoberta, I/O, CPU, publicação. Esperas externas reagendam jobs no banco. Deduplicação por origem e conta. Publicação por destino; falha ambígua fica unknown e requer reconciliação antes de qualquer reenvio. Aprovação editorial por padrão, automação opcional explícita por workspace.

Segurança: cookies HttpOnly/SameSite, sessões com hash no banco, CSRF/Origin nas mutações, hash de senha scrypt, chaves de integração cifradas com AES-256-GCM, limites de payload/rate limit, queries parametrizadas e escopadas por tenant, DNS fixado após validação de IP público, allowlist de hosts e redirecionamentos, subprocessos sem shell. O yt-dlp passa por proxy de egress com a mesma validação de destino; DNS não é resolvido no subprocesso para requests HTTP(S).

Entrega: código completo e Docker Compose para VPS; prévia privada do painel com dados demonstrativos persistidos apenas no navegador. A demonstração não publica nas redes e não armazena credenciais. Produção inicia sem dados fictícios e exige credenciais reais. Integrações remotas serão testadas com mocks de protocolo; publicação real depende de contas e permissões que não estão disponíveis nesta sessão.

Limites declarados: nenhuma garantia de duração de coleta/ingestão de terceiros; nenhuma garantia de exactly-once externo quando a resposta remota é desconhecida; nenhuma garantia universal de compatibilidade com qualquer link. A aplicação não altera o repositório anterior.

Aceite: build, testes de segurança, fluxo multi-tenant e sessões; teste de concorrência da fila no PostgreSQL quando disponível; API testável por injeção; revisão independente; QA no navegador desktop e mobile; documentação de operação e credenciais.
