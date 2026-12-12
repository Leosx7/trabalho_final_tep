import { requireTeamSection } from '../../access';
import { TeamHeader, TeamNavigation } from '../../team-navigation';
import ClientLoginManager from '../../client-login-manager';
export const dynamic = 'force-dynamic';
export const metadata = {title:'Logins dos clientes | Mega Engenharia'};
export default async function Page(){
 const viewer=await requireTeamSection('processos');
 return <div className="team-workspace"><a className="skip-link" href="#logins-clientes">Pular para o conteúdo</a>
  <TeamHeader displayName={viewer.displayName}/><TeamNavigation sections={viewer.sections} active="processos" clientLogins/>
  <main className="wrap team-content" id="logins-clientes"><div className="team-breadcrumb">Equipe Mega <span>/</span> Logins dos clientes</div>
   <div className="team-page-heading"><div><div className="eyebrow">Acesso individual</div><h1>Logins dos clientes</h1>
    <p>Crie o acesso para cada cliente acompanhar o processo da própria casa.</p></div></div><ClientLoginManager/>
  </main></div>;
}
