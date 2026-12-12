import PasswordForm from '../password-form';
export const metadata={title:'Redefinir senha | Mega Engenharia'};
export default function Page(){return <main className="password-page"><section><div className="eyebrow">Recuperação de acesso</div><h1>Redefinir senha</h1><p>Use o código entregue pelo administrador. Ele vale por 30 minutos e pode ser usado uma única vez.</p><PasswordForm mode="reset"/></section></main>;}
