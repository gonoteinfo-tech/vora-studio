# VORA Implementation Plan

Goal: entregar painel profissional e backend operacional de pipeline para VPS.
Spec: docs/DESIGN.md.

## Restrições globais
- Node 24, PostgreSQL 17, português do Brasil, segurança por tenant.
- Sem credenciais embutidas, nenhuma publicação real nesta sessão.
- Demonstração visual explicitamente identificada; produção sem mocks.

## Review Focus
- Requisições a endereços internos, IPv6, redirects e DNS rebinding.
- Reinício e perda do lease durante chamada remota de publicação.
- Tentativas de acesso cruzado a outro tenant, sessão expirada e CSRF.
- Reprocessar um vídeo já publicado e excluir um job em andamento.
- Salvamento de credenciais em logs ou no bundle do navegador.

## Task 1 — Contratos e segurança
- [x] Tests: segredo adulterado, senha, SSRF IPv4/IPv6, URLs e backoff.
- [x] Implementar packages/core/src/{security,domain,config}.ts.
- [x] Rodar npm test.

## Task 2 — Persistência e API
- [x] Schema db/001-init.sql; filas com SKIP LOCKED e leases.
- [x] API auth, vídeos, fontes, configurações, eventos e métricas.
- [x] Testar isolamento, sessões, validação e ações idempotentes.

## Task 3 — Integrações e workers
- [x] Bright Data assíncrona com reutilização de snapshot; yt-dlp com egress validado.
- [x] Download limitado, Gemini, FFmpeg, upload R2 e publicação por destino.
- [x] Falhas recuperáveis, ambiguous publish, limites por conta e limpeza segura.
- [x] Verificar contratos de provider com transporte simulado e fila com PGlite.
- [ ] Verificação externa: PostgreSQL com múltiplas conexões e publicação real na VPS.

## Task 4 — Interface completa
- [x] Dashboard, biblioteca, pipeline, calendário, fontes, configuração e login.
- [x] Adicionar/importar link, pesquisar, filtrar, revisar, agendar, reproduzir e pausar.
- [x] Adaptador live API e demo local persistente separados.
- [x] Build e QA inicial desktop: importar, reproduzir e aprovar na demonstração.
- [x] QA visual mobile em viewport de 390 × 844: visão geral, navegação, importação e configurações; aparelho físico permanece fora da validação local.

## Task 5 — Entrega e operação
- [x] Dockerfiles/Compose com healthchecks, limites, proxy HTTPS e segredos gerados.
- [x] Guias de instalação, OAuth, backup, tuning e recuperação.
- [x] Revisão independente e correção dos achados importantes.
- [x] Publicar prévia privada e preparar distribuição para VPS.
