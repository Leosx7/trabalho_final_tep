import { requireTeamSection } from "../../access";
import TeamWorkspace from "../../team-workspace";
export const dynamic = "force-dynamic";
export const metadata = { title: "Documentos | Mega Engenharia" };
export default async function DocumentsPage() {
  const viewer = await requireTeamSection("documentos");
  return <TeamWorkspace section="documentos" viewer={viewer} />;
}
