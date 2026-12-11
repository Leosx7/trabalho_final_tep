/** Normalize plain text; authorization and parameterized queries remain mandatory. */
export function clientNameInput(value:unknown){
 if(typeof value!=='string'||/[<>\u0000-\u001f\u007f]/.test(value))return null;
 const text=value.normalize('NFC').trim().replace(/\s+/g,' ');
 return text.length>=2&&text.length<=160?text:null;
}
export function engineeringDescription(value:unknown){
 if(typeof value!=='string'||/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))return null;
 const text=value.normalize('NFC').trim();return text.length>0&&text.length<=6000?text:null;
}
/** Equal-length digests avoid early exit and variable-length secret comparison. */
export async function secretEqual(supplied:string,expected:string){
 if(expected.length<32||expected.length>255||/\s/.test(expected)||supplied.length>1024)return false;
 const e=new TextEncoder();const [a,b]=await Promise.all([crypto.subtle.digest('SHA-256',e.encode(supplied)),crypto.subtle.digest('SHA-256',e.encode(expected))]);
 const x=new Uint8Array(a),y=new Uint8Array(b);let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;
}
