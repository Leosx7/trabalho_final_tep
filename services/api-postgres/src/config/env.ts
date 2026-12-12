import { z } from 'zod';
const https = z.string().url().refine(value=>{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash;});
const bool = z.enum(['true','false']).transform(v=>v==='true');
export function readEnv(input:NodeJS.ProcessEnv=process.env){
 const c=z.object({NODE_ENV:z.enum(['development','test','production']).default('development'),PORTAL_ENABLED:bool.default(false),STORAGE_BUCKET:z.string().min(1).optional(),STORAGE_REGION:z.string().default('auto'),STORAGE_ENDPOINT:https.optional(),PORT:z.coerce.number().int().min(1).max(65535).default(3001),DATABASE_URL:z.string().url(),DATABASE_SSL:bool.default(false),DATABASE_CA_FILE:z.string().optional(),AUTH_ISSUER:https,AUTH_AUDIENCE:z.string().min(1),AUTH_JWKS_URL:https,UPLOAD_ROOT:z.string().startsWith('/'),CLAMDSCAN_BIN:z.string().startsWith('/').default('/usr/bin/clamdscan'),PAYMENTS_ENABLED:bool.default(false),STRIPE_SECRET_KEY:z.string().optional(),STRIPE_WEBHOOK_SECRET:z.string().optional(),STRIPE_LIVE_MODE:bool.default(false),WHATSAPP_ENABLED:bool.default(false),WHATSAPP_CONTRACT_CONFIRMED:bool.default(false),WHATSAPP_API_URL:z.string().optional(),WHATSAPP_API_TOKEN:z.string().optional()}).parse(input);
 const db=new URL(c.DATABASE_URL);if(!['postgres:','postgresql:'].includes(db.protocol))throw new Error('PostgreSQL URL required');
 if(['sslmode','sslcert','sslkey','sslrootcert'].some(k=>db.searchParams.has(k)))throw new Error('Configure TLS with DATABASE_SSL / DATABASE_CA_FILE, not URL flags');
 if(c.NODE_ENV==='production'&&!c.DATABASE_SSL)throw new Error('Production database TLS is required');
 if(c.PAYMENTS_ENABLED&&(!c.STRIPE_SECRET_KEY?.startsWith('sk_')||!c.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')))throw new Error('Configure Stripe before enabling the reference webhook');
 if(c.WHATSAPP_ENABLED&&(!c.WHATSAPP_CONTRACT_CONFIRMED||!c.WHATSAPP_API_TOKEN||!https.safeParse(c.WHATSAPP_API_URL).success))throw new Error('Confirm the WhatsApp contract and credentials first');
 if(c.PORTAL_ENABLED&&!c.STORAGE_BUCKET)throw new Error('Configure a private STORAGE_BUCKET before enabling the portal');
 return c;
}
export type Config=ReturnType<typeof readEnv>;
