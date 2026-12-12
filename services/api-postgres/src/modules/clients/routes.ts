import {Router} from 'express';
import {z} from 'zod';
import type {DB} from '../../db/pool.js';
import {requireAdmin,type Identity} from '../../security/auth.js';
import {clientName} from '../../security/text.js';
import {renameClient} from './repository.js';
export function clientRoutes(db:DB){const router=Router({mergeParams:true});
 router.patch('/:clientId',requireAdmin,async(req,res)=>{
  const id=z.uuid().parse(req.params.clientId);const input=z.object({name:clientName,version:z.number().int().min(1).max(2147483646)}).strict().parse(req.body);
  res.json(await renameClient(db,res.locals.identity as Identity,id,input.name,input.version));
 });return router;
}
