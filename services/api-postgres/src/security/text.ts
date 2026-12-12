import { z } from 'zod';
const normalize=(value:string)=>value.normalize('NFC').trim();
const controls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export const clientName=z.string().transform(v=>normalize(v).replace(/\s+/g,' ')).pipe(z.string().min(2).max(160).regex(/^[\p{L}\p{M}\p{N} .'’()-]+$/u));
export const shortText=z.string().transform(normalize).pipe(z.string().min(2).max(160).refine(s=>!controls.test(s)&&!/[<>\r\n]/.test(s)));
export const paragraph=z.string().transform(normalize).pipe(z.string().min(1).max(6000).refine(s=>!controls.test(s)&&!/[<>]/.test(s)));
export const requestInput=z.object({kind:z.enum(['engineering','remeasurement']),title:shortText,description:paragraph}).strict();
// Plain text is stored; the frontend must render as text, never innerHTML.
// Normalization is not an SQL defense: every repository query still uses bound parameters.
