# Coleta gratuita de Reels na VPS

O modo `COLLECTOR_PROVIDER=local` usa [gallery-dl](https://github.com/mikf/gallery-dl) 1.32.20 para fontes Instagram e [yt-dlp](https://github.com/yt-dlp/yt-dlp) para downloads de links e fontes YouTube/TikTok. Não usa créditos nem faz chamadas à Apify. A VPS, o Gemini, o R2 e os demais serviços mantêm seus próprios custos e limites.

## Atualizar a instalação AWS existente

No terminal da VPS, execute cada linha e pare se aparecer erro:

```bash
cd /opt/vora
git status --short
git pull --ff-only origin main
sudo sh scripts/update-free-collector.sh
```

Se houver alterações locais no código, revise antes de puxar. O script gera backup do banco e do `.env`, habilita o modo local, corrige somente os três parâmetros de concorrência se estiverem inválidos, constrói a imagem e espera os healthchecks de API e worker. Não gera outra MASTER_KEY. Os backups `.env.before-local-*` contêm segredos e ficam protegidos em 0600; mantenha o `.env` em 0600.

Instalações novas usam o modo local por padrão. O Docker já fornece gallery-dl e yt-dlp. Para desenvolvimento fora do Docker, instale `gallery-dl==1.32.20` e defina `GALLERYDL_BIN` se necessário.

## Conectar a sessão do Instagram

1. Abra Configurações → Conexões → Coleta gratuita.
2. Importe um arquivo de cookies Netscape `.txt` exportado de uma sessão sua conectada no Instagram. Exporte somente os cookies de `instagram.com`; arquivos com cookies de outros serviços são recusados.
3. Salve e clique em Sincronizar na fonte. A fila automática também volta a verificar fontes antigas em `unknown` no modo local.
4. Se houver desafio, sessão expirada ou limite de acesso, confira sua conta no próprio Instagram e renove o arquivo quando necessário.

Consulte as [opções de cookies do gallery-dl](https://gdl-org.github.io/docs/options.html) para exportação a partir de um navegador suportado. Cookies dão acesso à sessão: importe-os apenas no seu VORA por HTTPS e não os envie no chat ou em issues. O aplicativo não pede a senha do Instagram.

As sessões são criptografadas por estúdio. O painel recebe apenas indicadores de configuração; a sessão não retorna na API. Durante uma tarefa, o arquivo é criado em `/tmp` com permissão 0600 e removido em `finally`. O `/tmp` do container é temporário. Erros de subprocesso não imprimem stdout/stderr bruto. Envio ao servidor não comprova que a sessão ainda será aceita pela plataforma.

## Limites reais

- Instagram: perfis/Reels públicos acessíveis à sessão. A coleta anônima pode ser recusada; cookies normalmente são necessários para perfis. Não há garantia contra bloqueios ou alterações do Instagram.
- Facebook: links diretos de vídeos/Reels via yt-dlp, com sessão opcional. A enumeração automática de perfis Facebook não é suportada neste modo e retorna mensagem explícita. Fontes Facebook existentes são preservadas.
- YouTube/TikTok: mantêm a coleta por yt-dlp e podem ter restrições da origem.
- A descoberta local usa uma tarefa por vez e respeita a espera do gallery-dl entre requisições. Quantidade por fonte entre 1 e 50; ciclo de verificação de 15 minutos. Lotes grandes podem levar vários minutos: o prazo cresce com a quantidade, com teto de 20 minutos. Comece com 5 a 10 Reels por fonte. A deduplicação existente continua ativa.

## Diagnóstico

```bash
sudo docker compose --profile https ps
sudo docker compose exec -T worker gallery-dl --version
sudo docker compose logs --since=10m --tail=80 worker
```

O healthcheck comprova atividade do worker, não acesso ao Instagram. Uma coleta real depende de sessão válida e acesso de rede na VPS. As execuções de coleta antigas na Apify não são canceladas remotamente pelo VORA; confira o Console Apify se houver algum run ainda em andamento.

## Opção legada com Apify

Apenas para instalações que queiram continuar usando a API paga: configure `COLLECTOR_PROVIDER=apify` e as variáveis `APIFY_API_TOKEN`, `APIFY_INSTAGRAM_ACTOR` e `APIFY_FACEBOOK_ACTOR`. Recrie API e worker para aplicar. No modo local, credenciais Apify antigas ficam inativas e nunca são usadas como fallback.
