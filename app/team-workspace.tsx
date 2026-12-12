import ProjectRequests from "./project-requests";
import { chatGPTSignOutPath } from "./chatgpt-auth";
import { ChevronDown, FileText, FolderKanban, ShieldCheck, UsersRound } from "lucide-react";
import { TeamHeader, TeamNavigation } from "./team-navigation";
import type { TeamSection } from "@/lib/team-access";
import {
  DOCUMENT_CATEGORIES,
  PROJECT_CATEGORIES,
  ENGINEERING_CATEGORIES,
} from "@/lib/workspace-config";
import FileManager from "./file-manager";
import ClientWorkspace from "./client-workspace";
export default function TeamWorkspace({
  section,
  viewer,
}: {
  section: "documentos" | "projetos" | "clientes" | "engenharia";
  viewer: {
    displayName: string;
    sections: TeamSection[];
    authMethod: string;
    teamRole?: string;
  };
}) {
  const title =
    section === "documentos"
      ? "Documentos"
      : section === "clientes"
        ? "Clientes"
        : section === "engenharia" ? "Engenharia/Medição" : "Projetos";
  const Icon =
    section === "documentos"
      ? FileText
      : section === "clientes"
        ? UsersRound
        : FolderKanban;
  return (
    <div className="team-workspace">
      <a className="skip-link" href="#area-equipe">
        Pular para o conteúdo
      </a>
      <TeamHeader
        displayName={viewer.displayName}
        passwordAdmin={viewer.authMethod === "password"}
        signOutHref={chatGPTSignOutPath("/login")}
      />
      <TeamNavigation sections={viewer.sections} active={section} />
      <main className="wrap team-content" id="area-equipe">
        <div className="team-breadcrumb">
          Equipe Mega <span>/</span> {title}
        </div>
        <div className="team-page-heading">
          <div>
            <div className="eyebrow">
              <Icon size={16} />
              Gestão integrada
            </div>
            <h1>{title}</h1>
            <p>
              {section === "clientes"
                ? "Documentos, processos, planilhas e parcelas organizados por cliente."
                : section === "documentos"
                  ? "Central de contratos, termos, memoriais e documentos das obras."
                  : section === "engenharia" ? "Solicitações de engenharia, medições e arquivos da obra por cliente." : "Plantas, revisões e arquivos de cada etapa dos projetos."}
            </p>
          </div>
          <span className="team-access-badge">
            <ShieldCheck size={15} />
            Acesso autorizado
          </span>
        </div>
        {(section === "projetos" || section === "engenharia") && <ProjectRequests mode={section} />}
        {section === "clientes" ? (
          <ClientWorkspace sections={viewer.sections}/>
        ) : viewer.teamRole === "projetista" ? null : (
          <div className="workspace-category-list">
            {(section === "documentos"
              ? DOCUMENT_CATEGORIES
              : section === "engenharia" ? ENGINEERING_CATEGORIES : PROJECT_CATEGORIES
            ).map((category, i) => (
              <details
                key={category}
                className="workspace-category"
                open={i === 0}
              >
                <summary className={section !== "documentos" ? "project-file-summary" : undefined}>
                  <span className="team-card-icon" aria-hidden="true">
                    <Icon size={section === "documentos" ? 24 : 20} />
                  </span>
                  <span className={section !== "documentos" ? "project-file-name" : undefined}>{category}</span>
                  <span className="workspace-open-label">Abrir arquivos</span>
                  {section !== "documentos" && (
                    <ChevronDown className="project-file-chevron" size={18} aria-hidden="true" />
                  )}
                </summary>
                <FileManager section={section} category={category} />
              </details>
            ))}
          </div>
        )}
        <footer className="team-footer">
          <span>Mega Engenharia e Locações</span>
          <span>Conectado como {viewer.displayName}</span>
        </footer>
      </main>
    </div>
  );
}
