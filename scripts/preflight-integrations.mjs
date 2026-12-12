// Configuration check only. Never contacts providers, sends messages or prints secrets.
const e=process.env;
const secret=name=>Boolean(e[name]?.trim());
function https(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}}
function origin(value){try{const u=new URL(value);return https(value)&&u.pathname==='/';}catch{return false;}}
const checks={
 applicationOrigin:{configured:origin(e.APP_URL),customDomain:origin(e.APP_URL)&&!new URL(e.APP_URL).hostname.endsWith('.chatgpt.site')},
 whatsapp:{enabled:e.NOTIFICATIONS_ENABLED==='true',configured:https(e.WHATSAPP_API_URL)&&secret('WHATSAPP_API_TOKEN'),contractConfirmed:e.WHATSAPP_CONTRACT_CONFIRMED==='true',mode:e.WHATSAPP_MODE||'generic'},
 gateway:{enabled:e.PAYMENTS_ENABLED==='true',configured:secret('ASAAS_API_TOKEN')&&secret('ASAAS_WEBHOOK_TOKEN'),sandbox:e.ASAAS_API_URL==='https://api-sandbox.asaas.com/v3'},
 postgres:{configured:secret('DATABASE_URL'),tls:e.DATABASE_SSL==='true'},
};
console.log(JSON.stringify(checks,null,2));
if(process.argv.includes('--strict')&&(!checks.applicationOrigin.customDomain||!checks.whatsapp.configured||!checks.whatsapp.contractConfirmed||!checks.gateway.configured||!checks.postgres.configured||!checks.postgres.tls))process.exitCode=1;
