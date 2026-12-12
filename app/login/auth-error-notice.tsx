import {CircleAlert} from 'lucide-react';

export default function AuthErrorNotice({message}:{message:string}) {
  if(!message)return null;
  return <div className="auth-error-notice" id="client-auth-error" role="alert" tabIndex={-1} aria-labelledby="client-auth-error-title" aria-describedby="client-auth-error-message">
    <span className="auth-error-notice-icon" aria-hidden="true"><CircleAlert size={21}/></span>
    <div><h4 id="client-auth-error-title">Não foi possível continuar</h4><p id="client-auth-error-message">{message}</p></div>
  </div>;
}
