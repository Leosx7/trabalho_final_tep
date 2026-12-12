import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
export class HttpError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}
export const errors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (res.headersSent) return _next(error);
  if (error instanceof ZodError) { res.status(400).json({error:'invalid_input'}); return; }
  if (error instanceof multer.MulterError) { res.status(error.code==='LIMIT_FILE_SIZE'?413:400).json({error:'invalid_upload'}); return; }
  if (error instanceof HttpError) { res.status(error.status).json({error:error.code}); return; }
  if (error?.type === 'entity.too.large') { res.status(413).json({error:'body_too_large'}); return; }
  if (error?.type === 'entity.parse.failed') { res.status(400).json({error:'invalid_json'}); return; }
  // Never return SQL, stack traces, bearer tokens or request bodies to clients/logs.
  console.error(JSON.stringify({event:'request_failed',name:error?.name??'Error'}));
  res.status(503).json({error:'temporarily_unavailable'});
};
