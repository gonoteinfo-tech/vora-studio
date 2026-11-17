# Operação do VORA

## Observar o sistema

```bash
docker compose ps
docker compose logs --tail 100 api worker
docker compose exec api node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>r.text()).then(console.log)"
```

Cada worker mantém heartbeat em `/app/var/health`. O healthcheck indica atividade do processo, não sucesso de uma integração externa. Consulte o erro do vídeo/fonte e a etapa correspondente. Logs não imprimem corpos de requisição nem stderr bruto de yt-dlp/FFmpeg, porque podem conter cookies e URLs assinadas.

## Distinguir os tempos

O tempo total inclui descoberta remota, download, trabalho de CPU, upload, agenda/cooldown e processamento remoto. Um vídeo agendado ou limitado pela cota pode estar saudável mesmo sem avançar imediatamente. Um snapshot em execução é reutilizado; sincronizar de novo não dispara outro enquanto o trabalho conhecido está ativo.

Para latência da renderização, comece com uma tarefa CPU e duas threads, meça com seus vídeos e só então ajuste. A fila tem índice para claim, leases e alternância aproximada entre estúdios. Não há garantia de SLA sem medição na VPS.

## Falhas típicas

| Situação | Próximo passo |
|---|---|
| Não há worker saudável | Verifique logs, reinício, banco e limites de memória. |
| Falha de Gemini | Configure a chave, confirme modelo/cota ou escreva a descrição manual no editor. |
| Erro de coleta local | Confira a sessão em Coleta gratuita, acesso ao perfil, versão do gallery-dl e último erro da fonte. |
| URL de CDN expirada | O download remove a URL antiga e tenta obter uma nova coleta. |
| Sem espaço em disco | Libere arquivos fora da aplicação ou aumente o volume; não apague originais referenciados diretamente. |
| Token Meta inválido | Reconecte a conta; os jobs não ficam repetindo um erro definitivo de credenciais. |
| Estado de publicação desconhecido | Use Verificar publicação. Confira a rede. Não limpe checkpoints para forçar reenvio. |
| Publicação parcial | Tente novamente somente nos destinos pendentes; os destinos publicados são preservados. |
| Fonte sem confirmação do disparo | Confira a execução na Apify antes de solicitar manualmente outra coleta; ela pode ter sido cobrada. |

Uma intervenção manual em publicação desconhecida deve registrar a confirmação no destino, o ID remoto e a decisão do operador. A aplicação não transforma silêncio do provedor em confirmação de falha.

Se um snapshot conhecido exceder o prazo, **Sincronizar** na fonte ou **Tentar novamente** no vídeo renova o prazo de consulta do mesmo identificador. Um resultado já pronto é recolhido mesmo após o prazo original. Apenas um snapshot com falha terminal confirmada/404 perde o identificador, permitindo uma nova coleta explícita. Confira trabalhos sem confirmação no provedor antes de autorizar outro disparo.

**Tentar novamente** calcula todos os pré-requisitos ausentes da revisão atual. Descrição e edição podem voltar juntas; uma falha antiga não altera uma revisão mais recente. Reconectar a Meta após erro de verificação permite usar **Verificar publicação**, sem uma nova chamada de finalização.

## Backup

Execute `sh scripts/backup.sh` a partir da pasta do projeto. O script cria dump comprimido com permissões privadas. Faça backup do volume `media` se precisar preservar originais e logos. Guarde `MASTER_KEY` em um local seguro separado do banco: sem ela os tokens cifrados não podem ser recuperados.

O script verifica o retorno de `pg_dump`, o conteúdo e a integridade gzip antes de anunciar sucesso. Falha de dump ou compressão remove arquivos temporários e retorna código de erro; monitore esse código no agendamento de backup.

Teste restauração em um banco novo. Evite copiar arquivos internos do PostgreSQL enquanto ele está em uso. Não use `down -v` em atualizações.

## Atualizar

1. Faça backup e anote as versões em uso.
2. Atualize o código e confira alterações de schema, dependências e API.
3. Rode testes/build antes da atualização do serviço.
4. Execute `docker compose --profile https up -d --build`.
5. Confira healthchecks e faça um ensaio com um vídeo permitido.

As migrações são transacionais e usam advisory lock. No pacote inicial há somente a migração 001; futuras mudanças de schema devem criar uma nova migração em vez de editar a aplicada.

O yt-dlp está fixado pelo argumento `YTDLP_VERSION` do Dockerfile. Atualize para uma versão oficial após validar extração e proxy. Os sites de origem mudam com frequência. Não desative TLS nem habilite componentes remotos arbitrários para contornar falhas.

## Escopo da primeira versão

Conta do proprietário é criada por CLI, um estúdio por conta criada. A arquitetura e os testes cobrem isolamento de múltiplos estúdios. Convites de equipe, cobrança de planos, recuperação de senha por e-mail e trilhas de consentimento para republicação não estão implementados. Isso evita apresentar como disponíveis recursos que exigem serviços adicionais.

A exclusão de vídeos é lógica: o registro de origem continua reservado para deduplicação e preservação do histórico de publicação. Uma URL já removida não é importada como um novo vídeo. Fontes removidas ficam arquivadas e também mantêm a identidade. Esta versão não oferece restauração desses registros pelo painel; não os exclua para apenas pausar uma fonte. Use o botão de ativação.

Somente use conteúdos que você pode publicar. Guarde os registros de origem e as autorizações junto ao seu processo editorial. A aplicação preserva URL e autoria de origem, mas a coleta não concede direitos de uso.

## Coleta gratuita

O modo local é padrão. Fontes antigas `unknown` são elegíveis novamente sem criar runs Apify. A descoberta local é sequencial. Consulte [COLETA-GRATUITA.md](COLETA-GRATUITA.md) para instalação, sessões e limites. As orientações de snapshot/run acima valem somente para o modo opcional Apify.
