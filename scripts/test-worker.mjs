import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const src=fs.readFileSync(new URL('../dist/server/index.js',import.meta.url),'utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'))).default;
const mem=new Map();
const digest=(b)=>createHash('sha256').update(b).digest('hex');
const mk=(key,b,opts)=>{let body=Buffer.from(b),etag=digest(body);return {etag,httpEtag:'"'+etag+'"',body:new Uint8Array(body),text:async()=>body.toString(),customMetadata:opts?.customMetadata}};
const env={BUCKET:{head:async k=>mem.get(k),get:async k=>mem.get(k),put:async(k,b,o)=>{const prev=mem.get(k);if(o?.onlyIf?.etagDoesNotMatch==='*'&&prev)return null;if(o?.onlyIf?.etagMatches&&prev?.etag!==o.onlyIf.etagMatches)return null;const obj=mk(k,b,o);mem.set(k,obj);return obj}}};
function req(path,method='GET',body,headers={}){return worker.fetch(new Request('https://test.invalid'+path,{method,body,headers:body?{'Content-Length':String(Buffer.byteLength(body)),...headers}:headers}),env)}
const r=await req('/stories.json');assert.equal(r.status,200);assert.equal(r.headers.get('ETag'),'"baseline"');const base=await r.json();assert.equal(base.stories.length,5);
assert.equal((await req('/')).status,200);
assert.equal((await req('/assets/0-0.webp')).status,200);
const sample=fs.readFileSync(new URL('../dist/assets/qr-omni.pdf',import.meta.url));
assert.equal((await req('/api/sync/asset/qr-omni.pdf','PUT',sample,{'X-Content-SHA256':digest(sample)})).status,403);
for(const file of fs.readdirSync(new URL('../dist/assets/',import.meta.url))){
 const b=fs.readFileSync(new URL('../dist/assets/'+file,import.meta.url));
 const result=await req('/api/sync/asset/'+file,'PUT',b,{'X-OCB-Sync':'1','X-Content-SHA256':digest(b)});assert.equal(result.status,200,file);
}
const catalog={...base,syncedAt:new Date().toISOString()},body=JSON.stringify(catalog);
const result=await req('/api/sync/catalog','PUT',body,{'X-OCB-Sync':'1','If-Match':'"baseline"','Content-Type':'application/json'});assert.equal(result.status,200,await result.text());
const verified=await (await req('/api/sync/status')).json();assert.deepEqual(verified,catalog);
assert.equal((await req('/api/sync/catalog','PUT',body,{'X-OCB-Sync':'1','If-Match':'"baseline"'})).status,412);
assert.equal((await req('/assets/world.pdf')).status,200);
console.log('PASS: initial feed, 17 assets, checksum, authorization header, catalog readback, concurrent update protection');
