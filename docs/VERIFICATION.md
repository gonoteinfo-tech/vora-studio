# Validação da distribuição inicial

Data: 10 de novembro de 2026. Ambiente local Node 24.22.1.

| Verificação | Resultado |
|---|---|
| `npm test` | 44 testes aprovados; nenhum ignorado |
| `npm run build` | TypeScript e Vite aprovados |
| `npm audit --omit=dev` | Zero vulnerabilidades conhecidas nas dependências de produção |
| FFmpeg | Vídeo normalizado real e miniatura gerados de entrada horizontal sem áudio |
| SQL / API | PGlite: isolamento, CSRF, sessão, paginação, calendário, leases e estados de publicação |
| Integrações | Contratos com transportes simulados: coleta em lote, polling, resposta Gemini, quotas e publicação ambígua |
| Recuperação | Interleavings controlados: verificador atrasado, perda de lease, revisão antiga, falha paralela e retomada de snapshot |
| Interface | Importação, player e aprovação na prévia desktop; teste React para atualização de descrição e sessão expirada |
| Docker / PostgreSQL instalado | Não executados: indisponíveis neste ambiente |
| QA visual mobile | Revisão visual concluída em viewport de 390 × 844: navegação, importação e configurações sem transbordamento horizontal |
| Provedores reais / capacidade da VPS | Pendentes das credenciais e do ambiente de destino |

A validação local não demonstra concorrência entre processos PostgreSQL reais, permissões aprovadas da Meta, disponibilidade dos Actors e dados da Apify, limites comerciais da conta, política R2 nem tempo de execução na sua VPS. Faça um ensaio controlado após instalar e conectar os serviços. O painel de produção inicia vazio, com publicação automática desativada.

## Atualização visual — 10 de novembro de 2026

Nova paleta azul elétrico, grafite e branco, com Inter Variable servida localmente. Corpo e editor de 16 px; descrições de 14–15 px; navegação de 16 px; títulos responsivos de 29–48 px. Textos auxiliares e indicadores usam 12–14 px conforme sua função, sem a escala antiga de 4–11 px.

Validação desta atualização: build TypeScript/Vite e build da demonstração aprovados; cinco testes existentes de interface/sessão aprovados. Fonte Inter confirmada como carregada pelo navegador. Inspeção desktop da visão geral, configurações e editor; inspeção em iframe com viewport mobile de 390 × 844 da visão geral, navegação, modal de importação e configurações. Não houve transbordamento horizontal do documento nessas verificações. Não substitui teste em aparelho físico.

Contrastes calculados dos pares principais: texto principal/fundo 16,41:1; texto secundário/branco 7,58:1; metadados/fundo 5,83:1; branco/azul do botão 5,17:1; navegação/fundo grafite 11,95:1. Isso verifica esses pares, não constitui auditoria completa de acessibilidade.
