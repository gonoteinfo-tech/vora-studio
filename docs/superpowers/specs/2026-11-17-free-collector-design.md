# Coleta gratuita na VPS

Pedido: encontrar e implementar uma alternativa gratuita à Apify no VORA existente. A escolha técnica foi delegada pelo usuário.

## Decisão e alternativas

gallery-dl coleta perfis/Reels Instagram; yt-dlp continua responsável por downloads e YouTube/TikTok. O extrator de perfis Instagram do yt-dlp está marcado como não funcional no código oficial. Instaloader seria uma segunda dependência com necessidade semelhante de sessão; gallery-dl oferece um extrator específico de Reels e saída JSON pronta para o pipeline. A escolha por gallery-dl é de implementação.

O modo padrão passa a `COLLECTOR_PROVIDER=local`. Apify fica disponível somente por seleção explícita no ambiente, sem fallback pago automático. Facebook aceita links diretos no modo local; a enumeração de perfis Facebook não é suportada e deve produzir mensagem explícita, sem fingir sucesso ou retornar zero resultados silenciosamente.

## Segurança e comportamento

Sessões Netscape são opcionais, isoladas por estúdio, criptografadas no banco e nunca retornam ao navegador. Cookies são restritos ao domínio da plataforma e materializados em arquivo 0600 apenas durante a tarefa. Os subprocessos usam a saída HTTPS validada já existente, sem shell nem credenciais de outros serviços no ambiente. stdout de metadados é limitado; stderr não é persistido.

Coleta local é síncrona no worker: não cria snapshots pagos nem estados ambíguos remotos. Fontes antigas `unknown` voltam a ser elegíveis no modo local. Reutilizam-se normalização, deduplicação, fila, legendas, FFmpeg, R2 e publicação. Login, desafios e limites do Instagram continuam dependentes da plataforma; não se promete disponibilidade sem cookies ou ausência de bloqueios.

## Entrega e validação

Adicionar Docker com gallery-dl fixado, configuração de sessões no painel, erros seguros, testes de isolamento/limites/retomada e script de atualização com backup e validação de saúde. Corrigir no script os valores inválidos de concorrência que já impediram o worker de iniciar. Sem acesso SSH/AWS configurado neste ambiente, a implantação efetiva na VPS permanece dependente da execução do script ou de acesso autorizado à instância. Validar coleta real somente com sessão e rede da VPS; testes simulados não comprovam acesso ao Instagram.
