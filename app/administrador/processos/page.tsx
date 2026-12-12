import { requireTeamSection } from '../../access';
import { TeamHeader, TeamNavigation } from '../../team-navigation';
import ProcessManager from '../../process-manager';
export const dynamic='force-dynamic';
export const metadata={title:'Processos dos clientes | Mega Engenharia'};
export default async function Page(){const viewer=await requireTeamSection('processos');return <div className="team-workspace"><a className="skip-link" href="#processos">Pular para o conteúdo</a><TeamHeader displayName={viewer.displayName}/><TeamNavigation sections={viewer.sections} active="processos"/><main className="wrap team-content" id="processos"><div className="team-breadcrumb">Equipe Mega <span>/</span> Processos</div><div className="team-page-heading"><div><div className="eyebrow">Da construção à entrega</div><h1>Processos dos clientes</h1><p>Organize as etapas e mantenha cada cliente informado sobre a própria casa.</p></div></div><ProcessManager/></main></div>;}
