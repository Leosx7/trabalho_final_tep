import PasswordForm from '../password-form';
export const metadata={title:'Criar Nova Senha | Mega Engenharia'};
export default function Page(){return <main className="password-page"><section><div className="eyebrow">Primeiro acesso · Equipe Mega</div><h1>Criar Nova Senha</h1><p>Defina sua senha pessoal para liberar o acesso ao sistema. Esta etapa é obrigatória.</p><PasswordForm mode="first"/></section></main>;}
