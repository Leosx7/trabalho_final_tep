import PasswordForm from '../password-form';
export const metadata={title:'Esqueci minha senha | Mega Engenharia'};
export default function Page(){return <main className="password-page"><section><div className="eyebrow">Equipe Mega</div><h1>Esqueci minha senha</h1><p>Informe seu usuário. A administração poderá gerar um código temporário para você redefinir sua senha.</p><PasswordForm mode="forgot"/></section></main>;}
