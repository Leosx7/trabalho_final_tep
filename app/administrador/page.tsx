import { teamLanding } from "@/lib/team-access";
import type { Metadata } from "next";
import { ShieldAlert, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getViewer } from "../access";
import { chatGPTSignOutPath } from "../chatgpt-auth";
import { redirect } from "next/navigation";
import Dashboard from "../dashboard";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Administração | Mega Engenharia" };
export default async function AdminPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (viewer.role === "staff") redirect(teamLanding(viewer.sections));
  if (viewer.role !== "admin") return <main className="restricted-page"><div><ShieldAlert size={42} /><div className="eyebrow">Área restrita</div><h1>Acesso não autorizado</h1><p>Sua conta tem acesso de cliente. O painel administrativo está disponível somente para contas autorizadas pela administração.</p><div className="restricted-actions"><Button asChild className="btn"><a href="/cliente">Ir para minha área</a></Button><Button asChild variant="outline"><a href={chatGPTSignOutPath("/login")} target="_top">Entrar com outra conta</a></Button></div><a href="/inicio" className="back-link"><ArrowLeft size={17} />Voltar ao site</a></div></main>;
  return <Dashboard whatsappTests={viewer.id==='admin:admin_demo'} sections={viewer.sections} mode="admin" displayName={viewer.displayName} isAdmin signOutHref={chatGPTSignOutPath("/login")} passwordAdmin={viewer.authMethod === "password"} />;
}
