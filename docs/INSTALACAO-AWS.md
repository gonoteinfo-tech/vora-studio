# Instalar o VORA na AWS — passo a passo

Este guia instala o [VORA Studio](https://github.com/gonoteinfo-tech/vora-studio) em uma **instância Amazon EC2 com Ubuntu Server 24.04 LTS, arquitetura x86_64**, usando Docker, PostgreSQL, worker e HTTPS automático.

Você fará a instalação no painel da AWS e no terminal. Não é necessário instalar Node.js, PostgreSQL, FFmpeg ou yt-dlp diretamente no Ubuntu: a imagem Docker do projeto fornece esses componentes.

**Referência:** arquivos da branch `main`, conferidos em 10 de novembro de 2026. Os comandos foram revisados contra o código e a documentação dos fornecedores; este guia não registra uma instalação executada em uma conta AWS.

## Antes de começar

Separe:

- Acesso à sua conta AWS e permissão para criar uma EC2, disco EBS, Security Group e Elastic IP.
- Acesso ao repositório privado `gonoteinfo-tech/vora-studio` no GitHub.
- Um domínio ou subdomínio cujo DNS você possa editar. O exemplo deste guia é `studio.seudominio.com.br`.
- Seu computador com PowerShell e cliente SSH, caso use Windows.
- Para processar e publicar depois: credenciais de Gemini, Cloudflare R2 e Meta; sessão Instagram para a coleta gratuita quando exigida.

Use uma instância nova e dedicada. Os comandos de instalação do Docker abaixo são para Ubuntu 24.04 x86_64. Se a máquina já hospeda outro sistema, confira especialmente quem usa as portas 80 e 443 antes de aplicar este roteiro.

**Onde executar:** blocos `powershell` são no seu Windows; blocos `bash` são no terminal da VPS depois de conectar por SSH. Substitua `SEU_IP_PUBLICO`, `studio.seudominio.com.br`, nomes de arquivos e e-mail pelos seus dados reais. Não use o domínio de exemplo na instalação final.

## 1. Criar a instância EC2

No [console do EC2](https://console.aws.amazon.com/ec2/), escolha uma região e abra **Instances → Launch instance**. Para um público no Brasil, São Paulo (`sa-east-1`) é uma opção; compare o custo na região escolhida antes de contratar.

Configuração inicial sugerida para este projeto:

| Campo | Valor |
|---|---|
| Nome | `vora-studio` |
| Imagem | Ubuntu Server **24.04 LTS**, publicada pela Canonical |
| Arquitetura | **64-bit x86 / x86_64** |
| Tipo | **`c7i.xlarge` — 4 vCPU e 8 GiB de RAM** |
| Compra | On-Demand, para começar sem depender de interrupções de Spot |
| Disco raiz | EBS `gp3`, **60 GiB**, com criptografia |
| Rede | Sub-rede pública, com rota para Internet Gateway |
| IPv4 público | Habilitado; depois será substituído por um Elastic IP |
| Metadados | IMDSv2 obrigatório |
| Chave de acesso SSH | Criar ou selecionar um par de chaves; baixar o arquivo `.pem` |

A família C7i é uma escolha inicial do guia para a codificação de vídeo; a especificação de `c7i.xlarge` consta na [tabela oficial da AWS](https://aws.amazon.com/ec2/instance-types/c7i/). O Compose atual define limites de CPU que somam 3,75 vCPU. Uma instância de 1 vCPU ou 1 GiB não atende a esse perfil sem mudanças no projeto. O desempenho real depende dos vídeos e deve ser medido.

O disco deve manter espaço para imagens Docker, banco e arquivos de trabalho. Aumente a capacidade se guardar muitos originais. Os 60 GiB são um ponto de partida, não uma garantia para qualquer volume de coleta.

**Custos:** a configuração sugerida não pressupõe gratuidade. EC2, EBS, snapshots, IPv4 público e tráfego de saída podem gerar cobrança. O R2 não elimina o tráfego de saída cobrado pela AWS quando a EC2 envia vídeos para fora. Confira a [calculadora da AWS](https://calculator.aws/) e configure um orçamento na sua conta.

### Regras de entrada do Security Group

Crie um grupo chamado `vora-web`, associado à instância:

| Tipo | Protocolo | Porta | Origem |
|---|---|---|---|
| SSH | TCP | 22 | **My IP / Meu IP**, equivalente ao seu IPv4 público com `/32` |
| HTTP | TCP | 80 | `0.0.0.0/0` |
| HTTPS | TCP | 443 | `0.0.0.0/0` |

Mantenha a saída padrão habilitada para o servidor acessar GitHub, repositórios de pacotes e provedores. Não crie regras públicas para `4000`, `8080` ou `5432`. A aplicação e o PostgreSQL ficam na rede interna do Docker.

As regras acima usam IPv4. Se você configurar IPv6 e publicar um registro AAAA, precisará também das regras HTTP/HTTPS correspondentes para IPv6. Para seguir este guia sem essa etapa, publique somente o registro A.

As regras se somam às de outros Security Groups associados. Remova uma eventual regra SSH de `0.0.0.0/0`; adicionar “Meu IP” não anula uma regra mais permissiva. Veja a [documentação dos Security Groups](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/creating-security-group.html).

Inicie a instância e espere os verificadores de status da AWS ficarem aprovados.

## 2. Fixar o IP e configurar o domínio

No EC2, abra **Network & Security → Elastic IPs**:

1. Aloque um Elastic IP na mesma região da instância.
2. Selecione o endereço e escolha **Associate Elastic IP address**.
3. Associe-o à instância `vora-studio`.
4. Anote esse IP: será o `SEU_IP_PUBLICO` dos próximos passos.

O Elastic IP permanece estável enquanto estiver alocado. A AWS cobra por IPv4 público, inclusive Elastic IP em uso ou ocioso; veja a [documentação](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html).

No provedor de DNS do seu domínio, crie:

| Tipo | Nome | Destino |
|---|---|---|
| A | `studio` | Seu Elastic IP |

Se o domínio for `seudominio.com.br`, esse registro cria `studio.seudominio.com.br`. Na Cloudflare, use **DNS only / Somente DNS** nesta instalação inicial, para verificar diretamente o HTTPS do servidor. Não deixe um registro AAAA apontando para outra máquina.

No seu Windows, confirme a resolução:

```powershell
Resolve-DnsName studio.seudominio.com.br -Type A
```

O resultado deve apontar para seu Elastic IP. Aguarde a atualização do DNS se ainda mostrar outro endereço.

## 3. Conectar pelo Windows

Supondo que a chave baixada esteja em `Downloads` e se chame `vora-aws.pem`, abra o PowerShell:

```powershell
ssh -i "$HOME\Downloads\vora-aws.pem" ubuntu@SEU_IP_PUBLICO
```

O usuário das imagens Ubuntu deste guia é **`ubuntu`**. A chave `.pem` fica no seu computador; não a envie para o GitHub nem para o servidor.

Na primeira conexão, confira a identidade da instância antes de aceitar a chave do host. A AWS explica como verificar a conexão e o fingerprint na [documentação de SSH](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/connect-linux-inst-ssh.html).

Se o Windows reclamar que a chave está com permissões abertas, ajuste **somente o arquivo `.pem` escolhido**, não uma pasta inteira:

```powershell
$chaveVora = "$HOME\Downloads\vora-aws.pem"
icacls.exe $chaveVora /reset
icacls.exe $chaveVora /grant:r "$($env:USERNAME):(R)"
icacls.exe $chaveVora /inheritance:r
ssh -i $chaveVora ubuntu@SEU_IP_PUBLICO
```

Depois de entrar, os próximos comandos Linux serão executados nessa conexão SSH. Se seu IP residencial mudar, atualize a regra **SSH / Meu IP** no Security Group para conseguir entrar novamente.

## 4. Preparar o Ubuntu e instalar o Docker

Confira o sistema:

```bash
cat /etc/os-release
uname -m
df -h /
```

Espere Ubuntu `24.04` e arquitetura `x86_64`. Se aparecer `aarch64`, sua instância é ARM; este roteiro escolheu x86_64 para manter o ambiente de referência.

Atualize os índices e instale os utilitários:

```bash
sudo apt-get update
sudo apt-get install --yes ca-certificates curl git nano
```

Adicione o repositório oficial do Docker. O bloco abaixo usa `noble` e `amd64` porque o sistema escolhido é Ubuntu 24.04 x86_64:

```bash
sudo install -d -m 0755 /etc/apt/keyrings
sudo curl --fail --silent --show-error --location \
  --output /etc/apt/keyrings/docker.asc \
  https://download.docker.com/linux/ubuntu/gpg
sudo chmod 0644 /etc/apt/keyrings/docker.asc

printf '%s\n' \
  'deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable' \
  | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null

sudo apt-get update
sudo apt-get install --yes docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker run --rm hello-world
sudo docker compose version
```

O `hello-world` deve informar que executou com sucesso. Use **`docker compose`**, com espaço; este projeto não usa o antigo comando `docker-compose`. A referência da instalação é a [documentação do Docker para Ubuntu](https://docs.docker.com/engine/install/ubuntu/).

Neste guia, os comandos do Docker usam `sudo`. Você não precisa adicionar seu usuário ao grupo `docker` para continuar.

## 5. Autorizar a leitura do repositório privado

Esta etapa dá à VPS acesso de **leitura somente ao repositório do VORA**. É uma chave diferente da `.pem` usada para entrar na EC2.

No terminal da VPS, como usuário `ubuntu`, gere a chave de implantação:

```bash
install -d -m 700 "$HOME/.ssh"
ssh-keygen -t ed25519 -C "vora-aws-readonly" -f "$HOME/.ssh/vora_github" -N ""
cat "$HOME/.ssh/vora_github.pub"
```

Esse procedimento é para a primeira configuração. Se o arquivo já existir, não o sobrescreva sem identificar para que está sendo usado. A chave privada sem senha exige proteção do servidor; a chave será limitada à leitura de um único repositório.

Copie **apenas a linha pública** que termina em `vora-aws-readonly`. No GitHub, abra seu repositório e entre em **Settings → Deploy keys → Add deploy key**:

- Título: `VORA AWS`.
- Key: cole o conteúdo do arquivo `vora_github.pub`.
- Deixe **Allow write access desmarcado**.

Salve a chave. Nunca copie o arquivo `vora_github` sem `.pub`. Veja a [documentação de deploy keys](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys).

Crie uma configuração SSH dedicada, sem substituir seu arquivo SSH geral:

```bash
cat > "$HOME/.ssh/vora-github.conf" <<'EOF'
Host github-vora
  HostName github.com
  User git
  IdentityFile ~/.ssh/vora_github
  IdentitiesOnly yes
EOF

chmod 600 "$HOME/.ssh/vora-github.conf" "$HOME/.ssh/vora_github"
ssh -F "$HOME/.ssh/vora-github.conf" -T github-vora
```

Na primeira conexão, compare o fingerprint mostrado com os [fingerprints oficiais do GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints). Confirme somente se corresponder.

A mensagem de sucesso menciona autenticação concluída e informa que o GitHub não fornece acesso de shell. Nesse teste, o SSH pode terminar com código `1` mesmo quando autenticou corretamente; avalie a mensagem. `Permission denied (publickey)` significa que a chave ainda não foi aceita.

## 6. Baixar o VORA na VPS

Prepare a pasta e clone o repositório:

```bash
sudo install -d -m 0750 -o ubuntu -g ubuntu /opt/vora

git -c core.sshCommand="ssh -F $HOME/.ssh/vora-github.conf" \
  clone git@github-vora:gonoteinfo-tech/vora-studio.git /opt/vora

cd /opt/vora
git config core.sshCommand "ssh -F $HOME/.ssh/vora-github.conf"
git branch --show-current
```

A branch esperada é `main`. A pasta deve conter `compose.yml`, `Dockerfile`, `.env.example`, `apps`, `packages` e `scripts`.

Se `/opt/vora` já contiver outra instalação ou arquivos, pare aqui e identifique o conteúdo. Não apague a pasta para forçar o clone.

## 7. Gerar os segredos e configurar o domínio

Ainda em `/opt/vora`, execute uma única vez:

```bash
sudo docker run --rm --user "$(id -u):$(id -g)" \
  -v "$PWD:/app" -w /app node:24-bookworm-slim \
  node scripts/generate-secrets.mjs

nano .env
```

O gerador cria `.env` com senha aleatória do banco e chave de criptografia. Se o arquivo já existir, ele não será substituído.

No editor, altere estas duas linhas para o seu domínio real:

```dotenv
APP_ORIGIN=https://studio.seudominio.com.br
VORA_DOMAIN=studio.seudominio.com.br
```

`APP_ORIGIN` leva `https://`; `VORA_DOMAIN` leva somente o nome do host, sem protocolo, caminho ou porta. Use exatamente o domínio configurado no DNS.

Mantenha:

```dotenv
NODE_ENV=production
DATA_DIR=/app/var
VITE_DEMO_MODE=false
```

No `nano`, salve com **Ctrl+O**, confirme com **Enter** e saia com **Ctrl+X**. Em seguida:

```bash
chmod 600 .env
sudo docker compose --profile https config --quiet
```

O último comando valida a configuração sem imprimir os segredos. Se não houver erro, continue. O Compose configura o endereço interno do banco automaticamente; não substitua `postgres` por `localhost` dentro dos containers.

Guarde uma cópia segura do `.env`, especialmente da `MASTER_KEY`. Não gere outra chave em atualizações: ela protege as credenciais já salvas. Alterar apenas `POSTGRES_PASSWORD` depois que o volume do banco já existe também não troca a senha armazenada no PostgreSQL.

## 8. Construir e iniciar a aplicação

```bash
cd /opt/vora
sudo docker compose build --pull api
sudo docker compose --profile https up -d --no-build
sudo docker compose --profile https ps
```

A construção pode levar vários minutos na primeira vez. API e worker usam a mesma imagem `vora-studio:local`; construir `api` já prepara a imagem dos dois serviços.

Você deverá ver:

| Serviço | Estado esperado |
|---|---|
| `postgres` | Em execução e `healthy` |
| `api` | Em execução e `healthy`, depois de iniciar e aplicar a migração |
| `worker` | Em execução e `healthy`, com heartbeat ativo |
| `caddy` | Em execução; não há healthcheck próprio configurado para ele |

O perfil **`https` é obrigatório neste roteiro** para iniciar o Caddy. O certificado é obtido e renovado por ele; para isso, DNS, portas 80/443 e volume persistente precisam estar corretos, conforme a [documentação do Caddy](https://caddyserver.com/docs/automatic-https).

Confira os logs:

```bash
sudo docker compose logs --tail 80 api worker
sudo docker compose --profile https logs --tail 80 caddy
```

Não use `compose.local.yml` nesta instalação pública: esse arquivo é destinado ao teste local por HTTP.

## 9. Criar o primeiro usuário

Com a API em execução, troque o e-mail abaixo pelo seu:

```bash
sudo docker compose exec -it api npm run admin:create -- seu@email.com "Meu estúdio"
```

Digite uma senha de **12 a 256 caracteres** quando o terminal solicitar. Ela não é passada na linha de comando. Aguarde a confirmação de criação do proprietário.

Abra no navegador:

```text
https://studio.seudominio.com.br
```

Entre com o e-mail e a senha criados. A instalação começa vazia. A conta “Jin Snow” e os vídeos da demonstração hospedada não são importados para sua VPS.

## 10. Conferir se a instalação está saudável

Na VPS, substitua o domínio do exemplo:

```bash
curl --fail --silent --show-error https://studio.seudominio.com.br/api/health
```

Resposta esperada nesta versão:

```json
{"status":"ok","service":"vora","version":"1.0.0"}
```

Esse endpoint confirma a API e a conexão ao banco. Ele não confirma as integrações externas nem o funcionamento do worker; confira o `healthy` do worker e os logs separadamente.

Verifique o armazenamento e o consumo:

```bash
df -h /
sudo docker stats --no-stream
sudo docker system df
```

As políticas de reinício do Compose e o serviço Docker habilitado permitem retomar os containers após reiniciar a instância. Os dados ficam nos volumes do Docker; mantenha o disco EBS e esses volumes.

## 11. Conectar os serviços no painel

Abra **Configurações → Conexões**:

| Conexão | O que configurar |
|---|---|
| Google Gemini | Chave da API, modelo disponível na sua conta e orientações de descrição |
| Coleta gratuita | gallery-dl e yt-dlp já instalados no Docker. Importe cookies Netscape da sessão Instagram quando necessário; veja [o guia](COLETA-GRATUITA.md). |
| Cloudflare R2 | Account ID, bucket, chaves de leitura/escrita do bucket e URL pública dos vídeos |
| Meta | Conta profissional/Página e token, ou OAuth quando o aplicativo Meta estiver configurado |

O banco PostgreSQL já roda na EC2; este roteiro não exige contratar RDS. A aplicação também não exige uma access key da AWS para executar esses quatro conectores.

### Habilitar o OAuth da Meta

Se quiser o botão de conexão OAuth, edite `.env` na VPS e preencha `META_APP_ID` e `META_APP_SECRET` com os dados do seu aplicativo Meta. Cadastre no aplicativo a URL de retorno exata:

```text
https://studio.seudominio.com.br/api/integrations/meta/callback
```

Depois de salvar as variáveis, recrie API e worker:

```bash
cd /opt/vora
sudo docker compose --profile https up -d --no-build --force-recreate api worker
```

Um simples `restart` não atualiza as variáveis de ambiente do container. A conexão depende das permissões e do modo aprovados para seu aplicativo Meta; consulte também o [README](../README.md#meta-oauth).

Ative explicitamente as contas de destino que poderão receber vídeos. Em **Minha marca**, envie sua logo; em **Publicação**, ajuste fuso horário e intervalo.

### Primeiro ensaio

1. Mantenha a publicação automática desativada.
2. Adicione um único vídeo que você tenha autorização para publicar.
3. Acompanhe download, descrição, edição e upload no pipeline.
4. Reproduza o resultado e revise a descrição.
5. Escolha os destinos e solicite a publicação.
6. Confira o post na rede e o estado final no painel.

Se um destino publicar e o outro falhar, use as ações da aplicação para retomar o pendente. Quando houver **verificação necessária**, confira o resultado antes de qualquer reenvio. A coleta e a confirmação da Meta têm tempos externos; a instalação não garante publicação em segundos.

## 12. Fazer backup

Backup do banco, com o script incluído:

```bash
cd /opt/vora
sudo sh scripts/backup.sh
sudo ls -lt backups
```

Guarde esse dump fora da instância. Para permitir que seu usuário `ubuntu` copie os backups gerados por esse comando:

```bash
sudo chown -R ubuntu:ubuntu /opt/vora/backups
chmod 700 /opt/vora/backups
find /opt/vora/backups -type f -name '*.gz' -exec chmod 600 {} \;
```

No PowerShell do seu computador, use o nome exato informado pelo script:

```powershell
scp -i "$HOME\Downloads\vora-aws.pem" ubuntu@SEU_IP_PUBLICO:/opt/vora/backups/NOME-DO-BACKUP.sql.gz .
```

Esse dump **não inclui** `.env`, logos e vídeos locais do volume `media`. Preserve também:

- Uma cópia protegida do `.env`/`MASTER_KEY`, separada do dump.
- O volume `media`, quando precisar recuperar logos e originais.
- Os objetos do bucket R2 conforme sua política de retenção.

Para uma cópia da máquina completa, use snapshots do EBS. Para snapshot consistente do disco raiz, programe uma parada da instância, conforme a [orientação da AWS](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-creating-snapshot.html); depois volte a iniciá-la e confira os serviços. Snapshot também gera cobrança. Teste a restauração em uma instância separada antes de depender do backup.

Não rode `docker compose down -v`, `docker volume prune` ou limpeza indiscriminada de volumes como procedimento de manutenção: isso pode remover banco e mídia.

## 13. Atualizar o VORA

O workflow do GitHub verifica o código. Ele **não faz deploy automático na EC2**. Para atualizar a VPS:

```bash
cd /opt/vora
sudo sh scripts/backup.sh
git status --short
git pull --ff-only origin main
sudo docker compose build --pull api
sudo docker compose --profile https up -d --no-build
sudo docker compose --profile https ps
```

Execute os passos um por vez e só avance se o anterior terminar sem erro. Se `git status` listar modificações locais, revise-as antes de puxar alterações; se o build falhar, não recrie os serviços com uma imagem antiga por engano.

Confira os logs, o endpoint de saúde e um vídeo de ensaio depois da atualização. Guarde os segredos existentes e consulte alterações de migração antes de atualizar uma instalação com dados. Para operação e recuperação, veja [OPERATIONS.md](OPERATIONS.md).

## 14. Resolver os problemas mais comuns

| Sintoma | O que conferir |
|---|---|
| SSH fica em timeout | IP público/Elastic IP correto, instância aprovada nos status checks, sub-rede pública e porta 22 liberada para seu IP atual |
| SSH informa `Permission denied (publickey)` | Usuário `ubuntu`, chave `.pem` associada à instância e permissões do arquivo no Windows |
| GitHub informa `Permission denied (publickey)` | Chave `.pub` cadastrada no repositório certo e comando SSH usando `vora-github.conf` |
| Site não abre | Registro A, regras TCP 80/443, rota pública e serviço `caddy` iniciado com o perfil `https` |
| Erro de certificado | DNS/AAAA incorreto, portas bloqueadas, outra aplicação ocupando 80/443 ou falha registrada nos logs do Caddy |
| Redirecionamento ou login falha | `APP_ORIGIN` exatamente igual à origem HTTPS acessada; recrie os containers após alterar `.env` |
| API informa erro de banco | Estado de `postgres`, `.env` original e logs; mudar a variável de senha não muda automaticamente um banco existente |
| `worker` fica `unhealthy` | Logs do worker, permissão do volume, memória disponível e banco acessível |
| Build interrompido por memória | Recursos da instância; use 8 GiB de RAM como ponto de partida deste guia e confira eventos de OOM |
| Vídeo não avança | Erro específico da etapa, chaves/datasets, cota Gemini, conta Meta ativada, URL pública R2, disco e limites do destino |
| `address already in use` | Outra aplicação ou container já está usando 80/443; resolva o conflito antes de reiniciar o Caddy |

Comandos úteis:

```bash
cd /opt/vora
sudo docker compose --profile https ps
sudo docker compose logs --tail 100 api worker postgres
sudo docker compose --profile https logs --tail 100 caddy
df -h /
sudo docker stats --no-stream
sudo ss -ltnp
```

Se sua AWS usa **Lightsail**, adapte a criação da máquina, o IP estático e as regras no firewall do Lightsail; as etapas Linux podem ser aproveitadas em Ubuntu 24.04 x86_64 com recursos compatíveis. Este roteiro detalha o EC2, não a interface do Lightsail.

## Conferência final

- [ ] Instância e disco dimensionados para os vídeos.
- [ ] SSH limitado ao seu IP; HTTP/HTTPS acessíveis.
- [ ] Domínio apontando para o Elastic IP correto.
- [ ] `.env` gerado, protegido e guardado fora do repositório.
- [ ] PostgreSQL, API e worker saudáveis; Caddy em execução.
- [ ] Acesso HTTPS e usuário proprietário funcionando.
- [ ] Credenciais e destinos configurados no painel.
- [ ] Um vídeo de ensaio validado de ponta a ponta.
- [ ] Backup fora da instância e recuperação planejada.
