import {getViewer} from '../../access';
import {redirect} from 'next/navigation';
import {TeamHeader,TeamNavigation} from '../../team-navigation';
import WhatsAppTests from '../../whatsapp-tests';
export const dynamic='force-dynamic';
export const metadata={title:'Testes do WhatsApp | Mega Engenharia'};
export default async function Page(){
 const viewer=await getViewer();
 if(!viewer)redirect('/login');
 if(viewer.id!=='admin:admin_demo'||!viewer.sections.includes('reservas'))redirect('/login');
 return <div className="team-workspace"><TeamHeader displayName={viewer.displayName}/><TeamNavigation sections={viewer.sections} active="whatsapp-tests" whatsappTests/><main className="wrap team-content"><div className="team-breadcrumb">Administração / Testes do WhatsApp</div><div className="team-page-heading"><div><div className="eyebrow">Exclusivo para admin_demo</div><h1>Testes do WhatsApp</h1><p>Confira cada aviso e teste o envio para o número autorizado. Nenhum cliente ou projetista recebe estes testes.</p></div></div><WhatsAppTests/></main></div>;
}
