import {requireTeamSection} from '../../access';
import TeamWorkspace from '../../team-workspace';
export const dynamic='force-dynamic';
export const metadata={title:'Engenharia/Medição | Mega Engenharia'};
export default async function Page(){const viewer=await requireTeamSection('engenharia');return <TeamWorkspace section="engenharia" viewer={viewer}/>;}
