import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {join,extname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileTypeFromBuffer} from 'file-type';
import sharp from 'sharp';
import {PDFDocument,PDFDict,PDFName,PDFArray} from 'pdf-lib';
import multer from 'multer';
import {HttpError} from '../http/errors.js';
const exec=promisify(execFile);
export const MAX_FILE_SIZE=10*1024*1024;
export const MAX_FILES=5;
sharp.cache(false);sharp.concurrency(1);
export const safeFilename=(name:string)=>/^[\p{L}\p{N} _()-]{1,120}\.(pdf|jpg|png)$/iu.test(name.normalize('NFC'));
export function uploadParser(directory:string){return multer({preservePath:true,storage:multer.diskStorage({destination:directory,filename:(_r,_f,cb)=>cb(null,randomUUID())}),limits:{fileSize:MAX_FILE_SIZE,files:MAX_FILES,fields:3,parts:8,fieldSize:24576,fieldNameSize:40,headerPairs:100},fileFilter:(_r,file,cb)=>{if(!safeFilename(file.originalname)){cb(new HttpError(400,'unsafe_filename_or_extension'));return;}cb(null,true);}}).array('attachments',MAX_FILES);}
export async function newUploadDirectory(root:string){await mkdir(root,{recursive:true,mode:0o700});return mkdtemp(join(root,'request-'));}
export async function clamScan(path:string,binary:string){
 try{await exec(binary,['--no-summary','--fdpass','--',resolve(path)],{timeout:30000,maxBuffer:16384,windowsHide:true});}
 catch(error){const e=error as {code?:number|string};if(e.code===1)throw new HttpError(400,'malicious_file');throw new HttpError(503,'antivirus_unavailable');}
}
export type ValidatedUpload={path:string;storedName:string;originalName:string;mime:string;size:number};
export async function validateUpload(file:Express.Multer.File,scan:(path:string)=>Promise<void>):Promise<ValidatedUpload>{
 if(!safeFilename(file.originalname)||file.size<=0||file.size>MAX_FILE_SIZE)throw new HttpError(400,'invalid_file');
 const buffer=await readFile(file.path);if(buffer.length!==file.size)throw new HttpError(400,'invalid_file');
 const actual=await fileTypeFromBuffer(buffer);const ext=extname(file.originalname).toLowerCase();const expected=ext==='.pdf'?'application/pdf':ext==='.jpg'?'image/jpeg':'image/png';
 // Neither the extension nor the MIME supplied by the browser is trusted alone.
 if(actual?.mime!==expected||file.mimetype!==expected)throw new HttpError(400,'file_type_mismatch');
 await scan(file.path); // Fail closed if the scanner is offline, not just when malware is detected.
 let output=buffer;
 if(ext==='.pdf'){
  let pdf:PDFDocument;try{pdf=await PDFDocument.load(buffer,{updateMetadata:false});}catch{throw new HttpError(400,'invalid_or_encrypted_pdf');}
  if(pdf.getPageCount()<1||pdf.getPageCount()>500)throw new HttpError(400,'pdf_page_limit');
  const forbidden=['JS','JavaScript','OpenAction','AA','Launch','EmbeddedFiles','EmbeddedFile','RichMedia','XFA','AcroForm','SubmitForm','ImportData','GoToR','URI'];
  let visited=0;
  const inspect=(object:unknown,depth=0)=>{
   if(++visited>200000||depth>100)throw new HttpError(400,'pdf_structure_limit');
   if(object instanceof PDFDict){
    for(const key of object.keys()){if(forbidden.includes(key.decodeText()))throw new HttpError(400,'active_pdf_rejected');inspect(object.get(key),depth+1);}
    const action=object.get(PDFName.of('S'));if(action instanceof PDFName&&forbidden.includes(action.decodeText()))throw new HttpError(400,'active_pdf_rejected');
   }else if(object instanceof PDFArray){for(const item of object.asArray())inspect(item,depth+1);}
  };
  for(const [,object] of pdf.context.enumerateIndirectObjects())inspect(object);
 }else{
  // Decode and re-encode: discard EXIF/metadata, trailing payload and polyglot content.
  try{const image=sharp(buffer,{limitInputPixels:16000000,failOn:'warning',animated:false}).rotate();output=await(ext==='.jpg'?image.jpeg({quality:90}):image.png()).toBuffer();}catch{throw new HttpError(400,'invalid_or_oversized_image');}
 }
 if(output.length>MAX_FILE_SIZE)throw new HttpError(413,'processed_file_too_large');
 const storedName=randomUUID()+ext;const path=join(file.destination,storedName);await writeFile(path,output,{flag:'wx',mode:0o600});await scan(path);
 return {path,storedName,originalName:file.originalname.normalize('NFC'),mime:expected,size:output.length};
}
export const removeUploadDirectory=(path:string)=>rm(path,{recursive:true,force:true});
