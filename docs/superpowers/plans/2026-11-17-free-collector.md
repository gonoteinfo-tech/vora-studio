# Free Collector Implementation Plan

> **For agentic workers:** Native execution in the current authorized session. Steps use checkbox tracking.

**Goal:** Coletar Reels Instagram na VPS sem serviço de scraping pago.

**Architecture:** gallery-dl entrega metadados ao pipeline atual; yt-dlp recebe cookies efêmeros para downloads. O modo local é padrão e a Apify exige escolha explícita.

**Tech Stack:** TypeScript, Node 24, gallery-dl 1.32.20, yt-dlp, PostgreSQL e Docker.

**Spec:** `docs/superpowers/specs/2026-11-17-free-collector-design.md`

## Global Constraints

- Sem fallback pago automático.
- Cookies Netscape de até 64 KiB por plataforma; arquivos efêmeros 0600.
- Sem enumeração falsa de perfis Facebook; explicar o limite.
- Preservar dados, deduplicação e publicação existentes.

## Review Focus

- Cookies de outro domínio ou expirados não devem ser enviados.
- Falhas devem limpar arquivos de sessão e ocultar conteúdo bruto.
- Fontes antigas `unknown` devem retomar no modo local.
- IDs de runs antigos não devem disparar chamadas pagas no modo local.
- Implantação deve parar se build ou saúde falhar.

## Tasks

- [x] Criar testes do parser de cookies, metadados gallery-dl e limpeza em falha; implementar `packages/core/src/collector.ts` e integração ao downloader.
- [x] Testar a descoberta local, deduplicação e ausência de chamadas Apify; adaptar worker e agendador.
- [x] Testar API com sessão criptografada, isolamento e retorno sem segredos; adicionar importação de cookies no painel.
- [x] Fixar dependência no Docker, documentar limites e adicionar script de atualização; executar testes/build, verificar CLI e enviar ao GitHub.
