export const TEAM_SECTIONS = ["reservas", "documentos", "projetos", "clientes", "lotes", "historico", "acessos", "processos", "financeiro", "engenharia"] as const;
export type TeamSection = typeof TEAM_SECTIONS[number];
export const TEAM_LINKS: { id: TeamSection; label: string; href: string }[] = [
  { id: "reservas", label: "Painel geral", href: "/administrador" },
  { id: "financeiro", label: "Financeiro", href: "/administrador/financeiro" },
  { id: "lotes", label: "Gerenciar lotes", href: "/administrador/lotes" },
  { id: "historico", label: "Histórico de Atividades", href: "/administrador/historico" },
  { id: "acessos", label: "Gerenciar acessos", href: "/administrador/acessos" },
  { id: "documentos", label: "Documentos", href: "/administrador/documentos" },
  { id: "processos", label: "Processos", href: "/administrador/processos" },
  { id: "clientes", label: "Clientes", href: "/administrador/clientes" },
  { id: "projetos", label: "Projetos", href: "/administrador/projetos" },
  { id: "engenharia", label: "Engenharia / Medição", href: "/administrador/engenharia" },
];
export function parseTeamSections(value: unknown): TeamSection[] {
  return Array.isArray(value) ? TEAM_SECTIONS.filter(section => value.includes(section) || (section === "engenharia" && value.includes("projetos"))) : [];
}
export function teamLanding(sections: readonly TeamSection[]) {
  return TEAM_LINKS.find(link => sections.includes(link.id))?.href ?? "/login";
}
export function sectionForPath(pathname: string): TeamSection | null {
  const path = pathname.replace(/\/+$/, "");
  if (path === '/administrador/logins-clientes' || path.startsWith('/administrador/logins-clientes/')) return 'processos';
  if (path === "/administrador/engenharia" || path.startsWith("/administrador/engenharia/")) return "engenharia";
  if (path === "/administrador/financeiro") return "financeiro";
  if (path === "/administrador/processos") return "processos";
  if (path === "/administrador/clientes" || path.startsWith("/administrador/clientes/")) return "clientes";
  if (path === "/administrador/lotes") return "lotes";
  if (path === "/administrador/historico") return "historico";
  if (path === "/administrador/acessos") return "acessos";
  if (path === "/administrador") return "reservas";
  if (path === "/administrador/documentos" || path.startsWith("/administrador/documentos/")) return "documentos";
  if (path === "/administrador/projetos" || path.startsWith("/administrador/projetos/")) return "projetos";
  return null;
}
