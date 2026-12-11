export const FILE_STAGES = ['Arquivo Pronto', 'Pronto para escrever', 'Arquivo Feito'] as const;
export const DOCUMENT_CATEGORIES = ['Contrato de prestação de serviços','Contrato aquisição e construção','Dossiês das obras','Memorial descritivo','Termo de entrega e garantias','Aditivos e requerimentos'];
export const PROJECT_CATEGORIES = ['Projetos arquitetônicos','Projetos complementares','Alterações de projeto','Acompanhamento dos projetos'];
export const CLIENT_DOCUMENT_FOLDERS = [{id:'personal',label:'Doc Pessoal'},{id:'contract',label:'Contrato'},{id:'issued',label:'Docs Emitidos'}] as const;
export const ENGINEERING_CATEGORIES = ['Engenharia','Medição','Acompanhamento da obra'];
export const isClientDocumentFolder=(value:string)=>CLIENT_DOCUMENT_FOLDERS.some(folder=>folder.id===value);
export const clientDocumentKey=(clientId:string,category:string,id:string)=>`workspace/clients/${encodeURIComponent(clientId)}/${category}/${id}`;
export const CLIENT_AREAS = ['Documentos / Processos','Planilhas','Parcelas'] as const;
export function canonicalTeamUsername(username:string){return username==='gestor_antigo_demo'?'gestor_demo':username;}
export function canAccessClients(username: string) { return ['admin_demo','gestora_demo','gestor_demo'].includes(canonicalTeamUsername(username)); }
export function canManageClientRecords(username:string){return canAccessClients(username)||['engenheira_demo','projetista_demo','projetista_antigo_demo'].includes(username);}
export function canAccessEngineering(username:string){return canAccessClients(username)||username==='engenheira_demo';}

export const canAccessAllProjects=(username:string)=>['projetista_demo','projetista_antigo_demo'].includes(username);
