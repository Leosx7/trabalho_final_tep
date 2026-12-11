import { TEAM_SECTIONS, parseTeamSections, teamLanding, type TeamSection } from "@/lib/team-access";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { chatGPTSignInPath, getChatGPTUser } from "./chatgpt-auth";

export async function getViewer() {
  const requestHeaders = await headers();
  if (requestHeaders.get("x-mega-admin-session") === "valid") {
    const username = requestHeaders.get("x-mega-admin-username") ?? "";
    const displayName = decodeURIComponent(requestHeaders.get("x-mega-admin-name") ?? "Administrador");
    const sections = parseTeamSections((requestHeaders.get("x-mega-team-sections") ?? "").split(","));
    const role = sections.includes("reservas") ? "admin" as const : "staff" as const;
    return { teamRole:requestHeaders.get("x-mega-team-role") ?? "equipe", id: `admin:${username}`, email: displayName, displayName, role, sections, authMethod: "password" as const };
  }
  const user = await getChatGPTUser();
  if (!user || !requestHeaders.get("oai-authenticated-user-id")) return null;
  // Worker overwrites this internal header from the server-side administrator allowlist.
  const role = requestHeaders.get("x-mega-role") === "admin" ? "admin" as const : "client" as const;
  const authMethod = requestHeaders.get("x-mega-client-session") === "valid" ? "supabase" as const : "chatgpt" as const;
  return { ...user, role, authMethod, sections: role === "admin" ? TEAM_SECTIONS.filter(s => s !== "clientes" && s !== "processos") as TeamSection[] : [] as TeamSection[] };
}

export async function requireViewer(returnTo: string) {
  const viewer = await getViewer();
  if (viewer) return viewer;
  redirect(chatGPTSignInPath(returnTo));
}

export async function requireTeamSection(section: TeamSection) {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (!viewer.sections.includes(section)) redirect(teamLanding(viewer.sections));
  return viewer;
}
