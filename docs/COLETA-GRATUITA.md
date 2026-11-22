# Coleta gratuita de Reels na VPS

O modo `COLLECTOR_PROVIDER=local` usa a API oficial da Meta para perfis profissionais do Instagram e yt-dlp para links de vídeo e fontes YouTube/TikTok. A coleta não consome créditos da Apify. A VPS, o Gemini e o R2 mantêm seus próprios custos e limites.

## Atualizar a instalação AWS existente

No terminal da VPS, execute cada linha e pare se aparecer erro:

```bash
cd /opt/vora
git status --short
git pull --ff-only origin main
sudo sh scripts/update-free-collector.sh
```

Se houver alterações locais no código, revise antes de puxar. O script gera backup do banco e do `.env`, habilita o modo local, corrige somente os três parâmetros de concorrência se estiverem inválidos, constrói a imagem e espera os healthchecks de API e worker. Não gera outra MASTER_KEY. Os backups `.env.before-local-*` contêm segredos e ficam protegidos em 0600; mantenha o `.env` em 0600.

## Autorizar a coleta do Instagram

1. Se você ainda estiver na versão que aceita cookies do Instagram, pause as fontes Instagram, remova a sessão salva no painel e confirme o alerta pelo aplicativo do Instagram. Depois atualize a VPS.
2. Abra **Configurações → Conexões → Coleta gratuita → Autorizar coleta com a Meta**. Selecione uma Página vinculada a uma conta profissional do Instagram. O aplicativo Meta usa a mesma URL de retorno da publicação: `https://SEU-DOMINIO/api/integrations/meta/callback`.
3. Autorize a leitura. A Meta exige `instagram_basic`, `instagram_manage_insights` e `pages_read_engagement` para Business Discovery. O VORA também pede `pages_show_list` para localizar a conta vinculada. Alguns vínculos via Business Manager exigem permissões adicionais conforme a documentação da Meta.
4. Ative uma fonte profissional em **Fontes**, clique em **Sincronizar** e confira o status. Se o painel ainda mostrar uma sessão antiga do Instagram, clique em **Salvar configuração** para removê-la do banco.

A coleta usa um token de usuário criptografado no banco. Para autorizar, o administrador precisa configurar `META_APP_ID` e `META_APP_SECRET` e habilitar no aplicativo Meta as permissões aplicáveis. Se a Meta revogar o token ou ele expirar, renove a autorização no painel.

Perfis profissionais podem ser coletados quando a Meta concede acesso e retorna um arquivo. A Meta pode omitir o arquivo de Reels com áudio licenciado ou com download desativado. Para perfis pessoais, a coleta automática via Meta não está disponível. Links diretos adicionados manualmente usam yt-dlp sem sessão do Instagram, quando a origem permite acesso público. O Facebook oferece links diretos com sessão opcional, e YouTube e TikTok continuam com yt-dlp.

[Referência da Meta para Business Discovery](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery)

## Diagnóstico

```bash
sudo docker compose --profile https ps
sudo docker compose logs --since=10m --tail=80 worker
```

O healthcheck comprova atividade do worker. Para confirmar a coleta, sincronize uma fonte profissional após autorizar a Meta. As execuções antigas na Apify podem ser consultadas no console da Apify.

## Opção legada com Apify

Apenas para instalações que queiram continuar usando a API paga: configure `COLLECTOR_PROVIDER=apify` e as variáveis `APIFY_API_TOKEN`, `APIFY_INSTAGRAM_ACTOR` e `APIFY_FACEBOOK_ACTOR`. Recrie API e worker para aplicar. No modo local, credenciais Apify antigas ficam inativas e nunca são usadas como fallback.
