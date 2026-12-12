import {createReadStream} from 'node:fs';
import {S3Client,PutObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';
import type {Readable} from 'node:stream';
export interface PrivateStorage {
 put(key:string,path:string,mime:string,size:number):Promise<void>;
 open(key:string):Promise<Readable>;
}
// The configured bucket must be private. Credentials remain only on the server.
// Use a dedicated IAM identity restricted to this bucket and the tenants/ prefix.
export function s3Storage(client:S3Client,bucket:string):PrivateStorage {
 return {
  async put(key,path,mime,size){
   await client.send(new PutObjectCommand({Bucket:bucket,Key:key,
    Body:createReadStream(path),ContentType:mime,ContentLength:size,
    CacheControl:'private, no-store',IfNoneMatch:'*'}));
  },
  async open(key){
   const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}));
   if(!object.Body)throw new Error('storage_empty_body');
   return object.Body as Readable;
  }
 };
}
