import { requireTeamSection } from './access';
import { TeamHeader,TeamNavigation } from './team-navigation';
import { chatGPTSignOutPath } from './chatgpt-auth';
import { LotsManager,ActivityHistory,AccessManager } from './management-tools';
export default async function AdminTools({section}:{section:'lotes'|'historico'|'acessos'}){
 const viewer=await requireTeamSection(section);const title=section==='lotes'?'Gerenciar lotes':section==='historico'?'Histórico de Atividades':'Gerenciar acessos';
 return <div className="team-workspace"><TeamHeader displayName={viewer.displayName} passwordAdmin={viewer.authMethod==='password'} signOutHref={chatGPTSignOutPath('/login')}/><TeamNavigation sections={viewer.sections} active={section}/><main className="wrap team-content"><div className="team-breadcrumb">Equipe Mega / Administração</div><div className="team-page-heading"><div><div className="eyebrow">Gestão integrada</div><h1>{title}</h1></div></div>{section==='lotes'?<LotsManager/>:section==='historico'?<ActivityHistory/>:<AccessManager/>}</main></div>;
}
