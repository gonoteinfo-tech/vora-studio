# Revisão e regressões antes da entrega

Revisão independente do commit inicial e5d6031: não foram demonstrados escape de tenant, bypass de SSRF ou exposição de segredos. Os cinco grupos de correções importantes receberam cenários de regressão, executados primeiro com falha e depois com sucesso:

1. Observações atrasadas da Meta não podem reverter publicação concluída ou ambígua.
2. Falhas de uma revisão antiga não podem modificar uma nova; a etapa CPU não pode esconder falha da descrição paralela; a nova tentativa precisa retomar todos os pré-requisitos ausentes.
3. Erro de credenciais durante verificação após commit precisa manter a ação de reconciliação acessível, sem reenviar a publicação.
4. Snapshots conhecidos podem terminar depois do prazo inicial; uma verificação explícita precisa conseguir retomá-los. Falhas terminais confirmadas devem permitir nova coleta deliberada.
5. Backup precisa detectar falha de pg_dump antes de anunciar um arquivo válido.

Correções concluídas: comparação de geração/container e transições condicionais da Meta; fencing de revisão; cancelamento de leases antigos ao reprocessar; retomada de todos os pré-requisitos ausentes; verificação manual acessível após erro de token/estado remoto; retomada do mesmo snapshot após o prazo; limpeza do identificador de snapshot com falha terminal confirmada; dump e compressão verificados separadamente.

Também corrigidos: rascunho obsoleto no editor, respostas de atualização antigas após expiração da sessão, cookie seguro no logout e exposição desnecessária do servidor de desenvolvimento. Upload R2 tem prazo total de dez minutos. Arquivos e fontes removidos preservam a identidade de origem para evitar duplicatas; o comportamento é documentado.

Resultado final local: 44 testes aprovados, build TypeScript/Vite aprovado e auditoria das dependências de produção sem vulnerabilidades conhecidas. Isso não equivale a uma certificação de segurança.

Verificação de produção pendente: Docker/Compose em execução, concorrência com conexões reais PostgreSQL, credenciais/escopos dos provedores, política R2 e medição na VPS. Os testes locais utilizam PGlite, FFmpeg real e transportes simulados para serviços externos.
