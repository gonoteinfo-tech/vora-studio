export const metaConnectionMessages = {
  cancelled: 'A autorização na Meta não foi concluída. Inicie uma nova conexão.',
  expired: 'A autorização expirou ou já foi usada. Inicie uma nova conexão.',
  unavailable: 'A conexão com a Meta está indisponível. Confira a configuração do aplicativo no servidor.',
  'code-exchange': 'A Meta recusou a troca do código de autorização. Confira as credenciais do aplicativo e a URL de retorno cadastrada na Meta, depois inicie uma nova conexão.',
  'token-exchange': 'Não foi possível obter o token de longa duração da Meta. Inicie uma nova conexão. Se persistir, confira os registros da API.',
  permissions: 'Não foi possível consultar as permissões concedidas na Meta. Inicie uma nova conexão.',
  'missing-permissions': 'A Meta não concedeu todas as permissões de coleta. Autorize as permissões solicitadas e selecione a Página vinculada ao Instagram.',
  pages: 'Não foi possível consultar as Páginas do Facebook na Meta. Confira o acesso à Página e tente conectar novamente.',
  'no-instagram': 'A Meta não retornou uma conta profissional do Instagram vinculada às Páginas autorizadas. Confira o vínculo e selecione a Página ao conectar novamente.',
  'no-pages': 'A Meta não retornou Páginas disponíveis para publicação. Confira seu acesso à Página e selecione-a ao conectar novamente.',
};

export type MetaConnectionStatus = 'success' | keyof typeof metaConnectionMessages;
