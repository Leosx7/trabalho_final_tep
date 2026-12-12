import {z} from 'zod';
export const categorySchema=z.enum(['personal','contract','issued']);
export const portalInput=z.object({
 terrain_description:z.string().normalize('NFC').trim().max(4000)
  .refine(v=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)),
 construction_progress:z.number().int().min(0).max(100).nullable(),
 version:z.number().int().min(1).max(2147483646)
}).strict();
export const pageInput=z.object({
 page:z.coerce.number().int().min(1).max(10000).default(1),
 limit:z.coerce.number().int().min(1).max(50).default(15)
});
