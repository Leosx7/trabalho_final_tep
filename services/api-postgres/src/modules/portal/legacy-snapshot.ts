import {createHash} from 'node:crypto';
import {z} from 'zod';
const cell=z.union([z.string(),z.number().finite(),z.boolean(),z.null()]);
const table=z.object({columns:z.array(z.string()).min(1),rows:z.array(z.record(z.string(),cell)),complete:z.literal(true)}).strict();
export const snapshotSchema=z.object({source_project:z.string().min(1),binding:z.string().min(1),captured_at:z.iso.datetime(),tables:z.record(z.string(),table)}).strict();
export const canonical=(v:unknown):string=>{
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v!==null&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}';
 return JSON.stringify(v);
};
export function digestRows(rows:unknown[]){return createHash('sha256').update(canonical(rows.map(canonical).sort())).digest('hex');}
export function validateSnapshot(input:unknown,layout:Record<string,string[]>){
 const snapshot=snapshotSchema.parse(input);
 if(snapshot.source_project!=='appgprj_6a959613d01c8191836bc73fcf2cc4c0'||snapshot.binding!=='DB')throw new Error('Unexpected source');
 if(canonical(Object.keys(snapshot.tables).sort())!==canonical(Object.keys(layout).sort()))throw new Error('Missing or unexpected legacy table');
 const manifest:Record<string,{count:number;digest:string;columns:string[]}>={};
 for(const [name,data] of Object.entries(snapshot.tables)){
  const expected=layout[name]!.slice().sort();
  if(canonical(data.columns.slice().sort())!==canonical(expected))throw new Error('Schema mismatch: '+name);
  for(const row of data.rows)if(canonical(Object.keys(row).sort())!==canonical(expected))throw new Error('Incomplete row: '+name);
  manifest[name]={count:data.rows.length,digest:digestRows(data.rows),columns:data.columns};
 }
 const digest=createHash('sha256').update(canonical({source:snapshot.source_project,binding:snapshot.binding,manifest})).digest('hex');
 return {snapshot,manifest,digest};
}
