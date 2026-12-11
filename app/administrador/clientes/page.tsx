import { requireTeamSection } from '../../access';
import TeamWorkspace from '../../team-workspace';
export const dynamic = 'force-dynamic';
export const metadata = {title:'Clientes | Mega Engenharia'};
export default async function ClientsPage() { const viewer=await requireTeamSection('clientes'); return <TeamWorkspace section="clientes" viewer={viewer}/>; }
