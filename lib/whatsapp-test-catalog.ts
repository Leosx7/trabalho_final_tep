import { NEW_PROJECT_NOTICE, WEEKLY_PROJECT_NOTICE, NEW_MEASUREMENT_NOTICE } from './notification-messages';
// Shared with the UI: test previews and provider payloads use the same notice text.
export const WHATSAPP_TEST_EVENTS = [
 {id:'connection',label:'Teste de conexão da Meta',message:'Envio do modelo padrão hello_world da Meta, em inglês. Este teste confirma a conexão; não é um aviso de projeto.'},
 {id:'new_project',label:'Nova solicitação de projeto',message:NEW_PROJECT_NOTICE},
 {id:'new_measurement',label:'Nova solicitação de Engenharia/Medição',message:NEW_MEASUREMENT_NOTICE},
 {id:'weekly_project',label:'Cobrança de projeto pendente',message:WEEKLY_PROJECT_NOTICE},
] as const;
