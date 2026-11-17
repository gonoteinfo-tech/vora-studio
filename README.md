# VORA — estúdio de conteúdo

Sistema novo para descobrir, preparar, revisar, agendar e publicar vídeos. Painel em português com identidade própria, biblioteca, editor com player, fontes, calendário, pipeline e conexões.

O pacote contém a aplicação para VPS, não apenas as telas. A prévia hospedada é uma demonstração separada: contas e conteúdos ilustrativos, sem conexão externa e sem campos para guardar credenciais reais. A instalação abaixo usa a API real, começa vazia e não ativa publicação automática por padrão.

[Abrir a prévia interativa do VORA](https://vora-studio.jinsnow322923244.chatgpt.site). A prévia tem acesso privado para o proprietário.

## Instalar na VPS

**AWS:** consulte o [guia completo de instalação no Amazon EC2](docs/INSTALACAO-AWS.md), com criação da instância, acesso pelo Windows, repositório privado, domínio, HTTPS, backup e diagnóstico.

Pré-requisitos: Linux, Docker Engine e Docker Compose v2, domínio apontado à VPS e portas 80/443 disponíveis. Para o perfil de recursos fornecido, planeje 4 vCPU, 4 GB de RAM e ao menos 20 GB de disco livre. A capacidade real depende da duração dos vídeos e deve ser medida na sua VPS.

1. Extraia este pacote em uma pasta, por exemplo `/opt/vora`.
2. Gere os segredos. Se Node 24 estiver instalado, execute `node scripts/generate-secrets.mjs`. Outra opção é `docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/app" -w /app node:24-bookworm-slim node scripts/generate-secrets.mjs`.
3. Edite `.env`: defina `APP_ORIGIN=https://studio.seudominio.com.br` e `VORA_DOMAIN=studio.seudominio.com.br` com seu domínio real. Os demais segredos já foram gerados. Não publique esse arquivo.
4. Inicie:

   ```bash
   docker compose --profile https up -d --build
   docker compose ps
   ```

5. Crie seu primeiro acesso. A senha é solicitada sem ser exibida:

   ```bash
   docker compose exec -it api npm run admin:create -- seu@email.com "Meu estúdio"
   ```

6. Abra seu domínio, entre e configure as conexões. Ative explicitamente as contas que poderão receber publicações.

O banco não é exposto na internet. API e worker usam o mesmo volume de mídia, com diretórios por estúdio. Caddy cuida do HTTPS. Não aponte este Compose sobre uma instalação existente: este pacote é um projeto novo.

## Testar no Windows ou localmente

Com Docker Desktop iniciado e motor Linux disponível, extraia o ZIP, abra o terminal na pasta e gere `.env` usando o comando Node acima. Execute:

```bash
docker compose -f compose.yml -f compose.local.yml up -d --build
docker compose exec -it api npm run admin:create -- seu@email.com "Meu estúdio"
```

Abra **http://localhost:8080**. Essa variação expõe a API apenas no localhost e usa cookies adequados ao teste HTTP local. O OAuth da Meta exige cadastrar uma URL de retorno aceita pela Meta; para produção, use o domínio HTTPS.

Para parar mantendo os dados: `docker compose stop`. O comando `docker compose down -v` remove volumes; não o utilize como rotina de atualização.

## Conectar as ferramentas

Em **Configurações → Conexões**, configure cada estúdio individualmente:

| Serviço | Dados necessários | Comportamento |
|---|---|---|
| Meta | OAuth, ou ID da conta/Página e token | A conta entra desativada. Você escolhe os destinos que quer habilitar. |
| Coleta gratuita | Sessão Instagram em arquivo Netscape, quando exigida pela origem | gallery-dl na VPS; yt-dlp para links de vídeo. Sem créditos Apify no modo local. |
| Gemini | API key | Gera descrição estruturada; o texto pode ser substituído por revisão manual. |
| R2 | Account ID, bucket, Access Key ID, Secret Access Key, URL pública | Upload por stream; prévia protegida no painel mesmo depois da limpeza local. |

As chaves salvas no painel são cifradas com AES-256-GCM e vinculadas ao estúdio. Não voltam a ser enviadas ao navegador. Variáveis globais opcionais em `.env` disponibilizam o serviço a todos os estúdios; use-as apenas quando isso for desejado.

### Meta OAuth

Configure `META_APP_ID` e `META_APP_SECRET` no servidor. No app Meta, registre exatamente `https://SEU-DOMINIO/api/integrations/meta/callback`. O fluxo usa Facebook Login e pede `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic` e `instagram_content_publish`.

É necessária conta profissional do Instagram vinculada à Página nesse fluxo. A disponibilidade para contas fora dos papéis de teste depende do modo e das permissões aprovadas do app Meta. Confira os requisitos atuais de revisão e acesso na Meta. As contas encontradas aparecem no painel desativadas até você selecionar os destinos.

`META_API_VERSION` é fixada por configuração; confira o prazo de suporte e teste antes de mudar de versão. O limite Facebook vem conservadoramente em 60 segundos e pode ser ajustado com `FB_MAX_DURATION_SECONDS` conforme o endpoint/versão e os limites vigentes da sua conta. Vídeos fora do limite do destino são recusados com mensagem explícita, sem corte automático.

### Coleta gratuita (padrão)

O modo `COLLECTOR_PROVIDER=local` usa gallery-dl para Reels de perfis Instagram e yt-dlp para links de vídeo e fontes YouTube/TikTok. Em **Configurações → Conexões → Coleta gratuita**, importe os cookies Netscape da sua sessão Instagram quando a origem exigir login. Os cookies ficam criptografados por estúdio e são usados em arquivo temporário 0600. Fontes antigas `unknown` voltam à fila local; não há fallback pago automático.

Facebook aceita links diretos de vídeos; o modo local não enumera perfis Facebook. A disponibilidade depende da origem e da sessão. Confira [instalação, sessões, limites e diagnóstico](docs/COLETA-GRATUITA.md). Para atualizar uma VPS existente, depois de `git pull`, execute `sudo sh scripts/update-free-collector.sh`.

Apify permanece somente como opção explícita com `COLLECTOR_PROVIDER=apify` e as variáveis `APIFY_*`. Esse modo pode gerar cobrança na Apify.

### R2

O bucket exige acesso público ou domínio público configurado para a Meta buscar os artefatos. Use domínio próprio na produção; configure a URL pública completa em Conexões. A chave do bucket precisa de leitura e escrita apenas nesse bucket. Os originais permanecem no volume privado da VPS.

Configure uma política de lifecycle no R2 para expirar artefatos após um prazo compatível com seu uso, por exemplo 30 dias, e cancelar multipart uploads incompletos. A aplicação não cria essa política na conta Cloudflare. O espaço exibido pelo painel reflete arquivos gerenciados no banco, não é a fatura nem uma medição completa do bucket.

## Pipeline e velocidade

1. No modo local, gallery-dl coleta metadados de Reels diretamente na VPS. Somente o modo opcional Apify usa runs assíncronos e consultas de estado.
2. Download usa URL de CDN quando disponível; caso contrário, usa yt-dlp com proxy de saída restrito.
3. Após o download, **descrição e edição avançam em paralelo**.
4. FFmpeg normaliza para 1080×1920, H.264, 30 FPS, AAC estéreo, 48 kHz, faststart e logo opcional. Vídeos já compatíveis, sem logo, passam por remux em vez de nova codificação.
5. Upload por stream para R2. O conteúdo só fica pronto quando a descrição e o vídeo correspondem à mesma revisão.
6. Revisão manual por padrão. Publicação automática é opcional e respeita a janela local; agendamentos manuais usam o horário escolhido.
7. Cada conta de destino tem publicação e checkpoint próprios, com intervalo reservado de forma atômica.

Quatro vias: descoberta, I/O, CPU e publicação. No modo local, a descoberta é sequencial; no modo Apify, o padrão é 2 tarefas de descoberta. As demais vias têm 3 de I/O, 1 de CPU global e 2 de publicação. `FFMPEG_THREADS=2` limita a codificação. Os parâmetros de concorrência ficam em `.env`. Aumentar threads ou workers sem medir pode deixar a VPS mais lenta.

Não há promessa de publicar em poucos segundos: a coleta, a rede e o processamento da Meta têm tempos externos. Os logs registram a duração local por etapa; meça separadamente espera de provedor, edição e confirmação de publicação.

## Segurança e recuperação

- Sessões HttpOnly/SameSite; cookie `__Host-` em HTTPS, CSRF, validação de Origin, rate limit e senha scrypt com salt.
- Queries parametrizadas e todos os recursos de API limitados ao estúdio autenticado. IDs externos não autorizam acesso a recursos de outro usuário.
- Downloads exigem HTTPS, hosts permitidos e DNS público fixado por conexão. Redirecionamentos são validados novamente. O yt-dlp recebe ambiente sem chaves da aplicação e usa o proxy restrito.
- FFmpeg recebe caminhos gerados pelo servidor, protocolos locais e formatos permitidos; processos têm tempo, threads e limites de container.
- Logos são validadas, limitadas a 16 MP, normalizadas para PNG e redimensionadas antes do uso.
- Jobs usam leases, heartbeat e fencing por token. Processos que perdem o lease não podem concluir a tarefa no banco.
- Uma resposta perdida de `media_publish` ou da finalização Facebook deixa a publicação em **verificação**, sem reenviar automaticamente. A reconciliação consulta o container/vídeo conhecido. Se a Meta continuar sem confirmar, o estado permanece explícito; confira a rede antes de qualquer intervenção do operador.
- Se Instagram publicar e Facebook falhar, a nova tentativa preserva o Instagram. Reprocessar conteúdo com envios pendentes exige cancelar esses envios primeiro; conteúdo já publicado não é reenviado automaticamente.
- A limpeza respeita a conclusão dos destinos e o prazo dos originais. Arquivos órfãos no diretório de trabalho são removidos depois de 24 h; objetos órfãos no R2 dependem do lifecycle configurado.

Sem descrição original, o sistema não inventa uma notícia: pede contexto ou permite que o usuário escreva uma descrição manual. “Descrição IA” é o texto da postagem, não legendagem sincronizada da fala.

Consulte [docs/OPERATIONS.md](docs/OPERATIONS.md) para backup, atualização e diagnóstico.

## Desenvolvimento e validação

Node 24+, PostgreSQL 17, FFmpeg, gallery-dl 1.32.20 e yt-dlp com runtime JavaScript Node. Instale dependências com `npm ci`. `npm run dev` inicia o painel e faz proxy de `/api` para a porta 4000; `npm run dev:api` inicia a API; `npm run worker` inicia o pipeline. Configure o ambiente antes.

```bash
npm test
npm run build
npm audit --omit=dev
```

Os testes usam PostgreSQL embarcado PGlite para SQL, sessões, autorização, fila, checkpoints e reconciliação. Há testes reais de FFmpeg e testes de contrato com transporte simulado para Apify, Gemini e Meta. PGlite não substitui um ensaio de concorrência com várias conexões em PostgreSQL instalado. A CI incluída roda testes, build e auditoria de dependências.

As integrações externas, o build Docker e uma publicação real devem ser validados no ambiente de destino com as suas credenciais. Nenhum token ou acesso de conta foi fornecido durante a criação deste pacote.

A distribuição inicial passou em 44 testes, build TypeScript/Vite e auditoria das dependências de produção. Consulte [docs/VERIFICATION.md](docs/VERIFICATION.md) para os resultados e limites da validação.

## Fontes visuais e licença

Fonte Inter Variable: projeto oficial rsms/inter, SIL Open Font License; arquivo em `public/assets/OFL-Inter.txt`. Fonte servida pela própria aplicação, sem requisições a serviços de fontes.
Fotos ilustrativas da prévia: Unsplash, IDs e URLs em [docs/ASSETS.md](docs/ASSETS.md). Os clipes da demonstração foram criados a partir dessas imagens e não são conteúdo coletado de perfis reais.
