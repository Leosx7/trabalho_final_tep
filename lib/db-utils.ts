import type { Database, Statement } from './reservations-api';
export type TransactionDB = Database & { batch(statements: Statement[]): Promise<unknown> };
export function transaction(db: Database, statements: Statement[]) {
  const batch=(db as TransactionDB).batch;
  if(typeof batch!=='function') throw new Error('Transações indisponíveis.');
  return batch.call(db,statements);
}
export const cleanText=(v:unknown,max=160)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max&&!/[<>\u0000-\u001f]/.test(v)?v.trim():null;
export function pageParams(url:URL){
  const raw=url.searchParams.get('page')??'1',size=url.searchParams.get('pageSize')??'10';
  if(!/^\d{1,7}$/.test(raw)||!['10','15','25'].includes(size)||Number(raw)<1)throw new Error('Paginação inválida.');
  return {page:Number(raw),pageSize:Number(size)};
}
export function pagination(total:number,page:number,pageSize:number){const totalPages=Math.max(1,Math.ceil(total/pageSize));return{total,page:Math.min(page,totalPages),pageSize,totalPages};}
export const mutationOrigin=(request:Request,intent:string)=>request.headers.get('origin')===new URL(request.url).origin&&request.headers.get('x-mega-intent')===intent&&(!request.headers.get('sec-fetch-site')||request.headers.get('sec-fetch-site')==='same-origin');
export async function readJson(request:Request,limit=8192){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))throw new Error('Envie JSON.');
 const r=request.body?.getReader();let length=0;const chunks:Uint8Array[]=[];if(!r)throw new Error('Dados ausentes.');
 try{for(;;){const v=await r.read();if(v.done)break;length+=v.value.length;if(length>limit){await r.cancel();throw new Error('Dados excedem o limite.');}chunks.push(v.value);}}finally{r.releaseLock();}
 const b=new Uint8Array(length);let i=0;for(const c of chunks){b.set(c,i);i+=c.length;}return JSON.parse(new TextDecoder().decode(b));
}
