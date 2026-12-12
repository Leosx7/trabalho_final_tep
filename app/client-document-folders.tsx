"use client";
import {useEffect,useState} from 'react';
import FileManager,{workspaceRequest} from './file-manager';
import ClientRequirements from './client-requirements';
import {CLIENT_DOCUMENT_FOLDERS,CLIENT_AREAS} from '@/lib/workspace-config';
export default function ClientDocumentFolders({clientId}:{clientId:string}){
 const [folder,setFolder]=useState<string>('personal'),[legacy,setLegacy]=useState<boolean|null>(null),[revision,setRevision]=useState(0);
 useEffect(()=>{let active=true;workspaceRequest('files?'+new URLSearchParams({section:'clientes',clientId})).then(r=>{if(active)setLegacy(r.files.some((f:{category:string})=>f.category===CLIENT_AREAS[0]));}).catch(()=>{if(active)setLegacy(true);});return()=>{active=false;};},[clientId,revision]);
 return <section className="client-document-folders"><ClientRequirements key={clientId+'requirements'} clientId={clientId}/><nav className="workspace-tabs" aria-label="Pastas de documentos">{CLIENT_DOCUMENT_FOLDERS.map(f=><button key={f.id} type="button" aria-pressed={folder===f.id} onClick={()=>setFolder(f.id)}>{f.label}</button>)}</nav>
  <FileManager key={clientId+folder+revision} section="clientes" category={folder} clientId={clientId} onFilesChanged={()=>setRevision(v=>v+1)}/>
  {legacy!==false&&<details className="legacy-documents"><summary>Documentos anteriores — classificar nas pastas</summary><p>Seus arquivos foram preservados. Use “Mover para” para escolher a pasta correta.</p><FileManager key={clientId+'legacy'+revision} section="clientes" category={CLIENT_AREAS[0]} clientId={clientId} allowUpload={false} onFilesChanged={()=>setRevision(v=>v+1)}/></details>}
 </section>;
}
