import { requireTeamSection } from "../../access";
import { TeamHeader, TeamNavigation } from "../../team-navigation";
import FinancePanel from "../../finance-panel";
export const dynamic = "force-dynamic";
export const metadata = { title: "Financeiro | Mega Engenharia" };
export default async function Page() {
  const viewer = await requireTeamSection("financeiro");
  return (
    <div className="team-workspace">
      <TeamHeader displayName={viewer.displayName} />
      <TeamNavigation sections={viewer.sections} active="financeiro" />
      <main className="wrap team-content">
        <div className="team-breadcrumb">Equipe Mega / Financeiro</div>
        <h1>Financeiro</h1>
        <FinancePanel admin />
      </main>
    </div>
  );
}
