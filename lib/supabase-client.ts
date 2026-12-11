"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { clientAuthFetch } from './client-auth-transport';

let clientPromise: Promise<SupabaseClient> | null = null;
type AuthConfig = { supabaseUrl: string; publishableKey: string; googleEnabled: boolean };
let configPromise: Promise<AuthConfig> | null = null;

export function getAuthConfig() {
  if (!configPromise) configPromise = fetch("/api/auth/config", { cache: "no-store", credentials: "same-origin" })
    .then(async response => {
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.supabaseUrl || !data?.publishableKey) throw new Error(data?.error || "Cadastro temporariamente indisponível.");
      return { supabaseUrl: data.supabaseUrl, publishableKey: data.publishableKey, googleEnabled: data.googleEnabled === true };
    }).catch(error => { configPromise = null; throw error; });
  return configPromise;
}

export function getSupabaseClient() {
  if (!clientPromise) {
    clientPromise = getAuthConfig()
      .then(data => createClient(data.supabaseUrl, data.publishableKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
          global: { fetch: clientAuthFetch(data.supabaseUrl) },
        })).catch(error => { clientPromise = null; throw error; });
  }
  return clientPromise;
}

export async function syncClientSession(accessToken: string) {
  const response = await fetch("/api/auth/session", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Authorization: `Bearer ${accessToken}`, "X-Mega-Intent": "client-auth" },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Não foi possível validar a sessão.");
  return data.user as { email: string; displayName: string };
}

export async function clearClientSession() {
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "X-Mega-Intent": "client-auth" },
  });
}
