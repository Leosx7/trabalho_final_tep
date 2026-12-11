/** Keep Supabase sessions and OAuth behavior; route Auth HTTP requests through this site's server. */
export function clientAuthFetch(supabaseUrl: string): typeof fetch {
  const origin = new URL(supabaseUrl).origin;
  return async (input,init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input));
    if (url.origin !== origin || !url.pathname.startsWith('/auth/v1/'))
      throw new Error('Destino de autenticação inválido.');
    const headers = new Headers(init?.headers || request?.headers);
    headers.set('X-Mega-Intent','client-auth');
    return fetch('/api/auth/provider/' + url.pathname.slice('/auth/v1/'.length) + url.search, {
      ...init, method:init?.method || request?.method || 'GET', headers,
      body:init?.body ?? (request?.body ? await request.text() : undefined),
      credentials:'same-origin',cache:'no-store',
    });
  };
}

export function clientAuthError(failure: unknown) {
  const detail = failure && typeof failure === 'object' ? failure as {message?:unknown;code?:unknown;status?:unknown;reasons?:unknown} : {};
  const message = typeof detail.message === 'string' ? detail.message : '';
  const code = typeof detail.code === 'string' ? detail.code : '';
  const reasons = Array.isArray(detail.reasons) ? detail.reasons : [];
  if (code === 'weak_password' || /password.*(?:at least|too short|weak|contain|characters)/i.test(message)) {
    if (reasons.includes('pwned') || /(?:leaked|breached|compromised)/i.test(message))
      return 'Essa senha já apareceu em vazamentos. Escolha uma senha diferente e que você não use em outros sites.';
    // "at least one character of each" is a character-type rule, not a length rule.
    const lengthMatch = message.match(/at least\s+(\d+)\s+characters?(?:\s+long)?[.!]?\s*$/i);
    const required = Number(lengthMatch?.[1]);
    const minimum = Number.isInteger(required) && required <= 128 ? Math.max(10, required) : 10;
    const strengthMessage = 'Sua senha precisa ser mais forte. Inclua letras maiúsculas, letras minúsculas, números e um símbolo, como !, @ ou #.';
    // Structured provider reasons take precedence over ambiguous English wording.
    if (reasons.includes('characters') && !reasons.includes('length') && !reasons.includes('min_length'))
      return strengthMessage;
    if (reasons.includes('length') || reasons.includes('min_length') || lengthMatch || /too short/i.test(message))
      return `Sua senha está curta. Use pelo menos ${minimum} caracteres.`;
    return strengthMessage;
  }
  if (code === 'same_password' || /new password.*different|same password/i.test(message))
    return 'Escolha uma nova senha diferente da senha anterior.';
  if (code === 'email_address_invalid' || /(?:invalid email|email address.*invalid|unable to validate email)/i.test(message))
    return 'Confira seu e-mail. Digite um endereço válido, como nome@exemplo.com.';
  if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(message))
    return 'Já solicitamos um e-mail há pouco tempo. Aguarde alguns minutos e confira sua caixa de entrada e a pasta de spam.';
  if (code === 'over_request_rate_limit' || detail.status === 429 || /too many requests|rate limit|security purposes.*seconds/i.test(message))
    return 'Foram feitas muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.';
  if (['otp_expired','session_expired','refresh_token_not_found'].includes(code) || /(?:token|link).*(?:expired|invalid)/i.test(message))
    return 'Seu link ou sua sessão expirou. Solicite um novo link de recuperação ou entre novamente.';
  if (code === 'signup_disabled' || code === 'email_provider_disabled' || /signups? not allowed|signups? disabled/i.test(message))
    return 'O cadastro está temporariamente indisponível. Entre em contato com a equipe Mega.';
  if (/error sending.*(?:confirmation|recovery).*email/i.test(message))
    return 'Não foi possível enviar o e-mail de confirmação. Aguarde alguns minutos e tente novamente.';
  if (/failed to fetch|fetch failed|load failed|networkerror|network request failed/i.test(message))
    return 'Não foi possível conectar ao serviço de acesso. Verifique sua conexão e tente novamente.';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) return 'E-mail ou senha inválidos.';
  if (code === 'user_already_exists' || /user already registered/i.test(message)) return 'Este e-mail já possui cadastro. Entre com sua senha.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) return 'Confirme seu e-mail antes de entrar. Confira também a caixa de spam.';
  // Preserve our own Portuguese guidance, without exposing unknown provider/debug messages.
  if (/^(Não|Confira|Confirme|Crie|Escolha|Informe|Selecione|Acesso|Sessão|Senha|Usuário|Cadastro|Muitas|Este|Esta|O link|Seu|Sua|Você|O serviço|Dados|Solicitação|Foram)\b/.test(message)) return message;
  return 'Não foi possível concluir esta tentativa. Confira os dados e tente novamente. Se continuar, fale com a equipe Mega.';
}

export function clientFormError(input: {mode:'login'|'signup'|'forgot'|'recovery';name:string;email:string;password:string;confirmPassword:string}): string | null {
  if (input.mode === 'signup' && input.name.trim().length < 2) return 'Informe seu nome completo para criar o cadastro.';
  if (input.mode !== 'recovery') {
    if (!input.email.trim()) return input.mode === 'login' ? 'Informe seu e-mail ou o usuário fornecido pela Mega.' : 'Informe seu e-mail para continuar.';
    if (input.mode !== 'login' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()))
      return 'Confira seu e-mail. Digite um endereço válido, como nome@exemplo.com.';
  }
  if (input.mode !== 'forgot' && !input.password) return 'Digite sua senha para continuar.';
  if (input.mode === 'signup' || input.mode === 'recovery') {
    if (input.password.length < 10) return 'Sua senha está curta. Use pelo menos 10 caracteres.';
    if (input.password.length > 128) return 'Sua senha está muito longa. Use no máximo 128 caracteres.';
    if (input.mode === 'recovery' && input.password !== input.confirmPassword) return 'As senhas não são iguais. Digite a mesma senha nos dois campos.';
  }
  return null;
}
