import { requireTeamSection } from "../../access";
import TeamWorkspace from "../../team-workspace";
export const dynamic = "force-dynamic";
export const metadata = { title: "Projetos | Mega Engenharia" };
export default async function ProjectsPage() {
  const viewer = await requireTeamSection("projetos");
  return <TeamWorkspace section="projetos" viewer={viewer} />;
}
