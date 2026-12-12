import type { Metadata } from "next";
import { getViewer } from "../access";
import Home from "../home";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mega Engenharia e Locações" };

export default async function PublicSitePage() {
  const viewer = await getViewer();
  return <Home initialLoggedIn={viewer?.authMethod === "supabase"} isAdmin={viewer?.role === "admin"}
    signInHref="/login" signOutHref="/login?logout=1" />;
}
