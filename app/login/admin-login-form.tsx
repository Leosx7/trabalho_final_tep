"use client";
import { useState, type FormEvent } from "react";
import { LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function AdminLoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Mega-Intent": "admin-login" },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(12000),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Não foi possível entrar.");
      window.location.assign(body.redirect === "/criar-senha" ? "/criar-senha" : "/administrador");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível entrar.");
      setBusy(false);
    }
  }

  return <form className="admin-login-form" onSubmit={submit} aria-busy={busy}>
    <div><Label htmlFor="admin-username">Usuário</Label><Input id="admin-username" name="username" placeholder="Seu usuário individual" autoComplete="username" maxLength={80} required value={username} disabled={busy} onChange={event => setUsername(event.target.value)} /></div>
    <div><Label htmlFor="admin-password">Senha ou token do primeiro acesso</Label><Input id="admin-password" name="password" type="password" autoComplete="current-password" maxLength={128} required value={password} disabled={busy} onChange={event => setPassword(event.target.value)} /></div>
    <small>No primeiro acesso, use seu token. Depois, utilize a senha que você criou.</small>
    <a className="forgot-password-link" href="/recuperar-senha">Esqueci minha senha</a>
    {error && <p className="admin-login-error" role="alert">{error}</p>}
    <Button type="submit" variant="outline" className="btn access-admin-button" disabled={busy}><LogIn />{busy ? "Verificando…" : "Entrar como administrador"}</Button>
  </form>;
}
