// Source template. scripts/build-worker.py embeds the checked-in UI and baseline previews.
const FOLDER_ID = '1hW81cCvQUV0xPxGCXAjIQ_tRuc-DgIzm';
const MAX_ASSET = 25_000_000;
const CATALOG_KEY = 'catalog/current.json';
const ASSET_PATH = /^assets\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}\.(webp|pdf|png|jpe?g)$/;
const ID = /^[a-zA-Z0-9_-]{1,120}$/;
const json=(value,status=200,extra={})=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...extra}});
function staticAsset(path){
  const obj=STATIC[path];if(!obj)return null;
  const bytes=Uint8Array.from(atob(obj.data),c=>c.charCodeAt(0));
  return new Response(bytes,{headers:{'Content-Type':obj.type,'Cache-Control':path.startsWith('assets/')?'private, max-age=86400':'private, no-cache','X-Content-Type-Options':'nosniff'}});
}
async function catalog(env){
  const item=await env.BUCKET.get(CATALOG_KEY);
  if(item){return {data:JSON.parse(await item.text()),etag:item.etag}}
  return {data:BASE_CATALOG,etag:'baseline'};
}
function validCatalog(c){
  if(!c||c.sourceFolderId!==FOLDER_ID||!Array.isArray(c.stories)||c.stories.length>2000||!Number.isFinite(Date.parse(c.syncedAt)))return false;
  const ids=new Set(),driveIds=new Set();
  return c.stories.every(s=>{
    if(!s||!ID.test(s.id)||!ID.test(s.driveId)||ids.has(s.id)||driveIds.has(s.driveId))return false;
    ids.add(s.id);driveIds.add(s.driveId);
    if(!Number.isInteger(s.pages)||s.pages<1||s.pages>300||!Array.isArray(s.images)||!Array.isArray(s.zoomImages)||s.images.length!==s.pages||s.zoomImages.length!==s.pages)return false;
    if(![...s.images,...s.zoomImages,...(s.pdf?[s.pdf]:[])].every(p=>typeof p==='string'&&ASSET_PATH.test(p)))return false;
    if(!['title','subtitle','category','status','note','modifiedTime'].every(k=>typeof s[k]==='string'&&s[k].length<=3000)||!Number.isFinite(Date.parse(s.modifiedTime)))return false;
    if(!Array.isArray(s.bullets)||s.bullets.length>3||!s.bullets.every(b=>typeof b==='string'&&b.length<1000)||!(s.script==null||typeof s.script==='string'&&s.script.length<=3000))return false;
    try{const u=new URL(s.url);return u.protocol==='https:'&&u.hostname==='drive.google.com'&&u.pathname===('/file/d/'+s.driveId+'/view')}catch{return false}
  });
}
function authorizedWrite(request){
  // Hosted owner-private Sites dispatch authenticates the caller independently.
  // The header is a CSRF barrier, not an authentication credential.
  const origin=request.headers.get('Origin');
  return request.headers.get('X-OCB-Sync')==='1'&&(!origin||origin===new URL(request.url).origin);
}
function assetType(p){return p.endsWith('.pdf')?'application/pdf':p.endsWith('.webp')?'image/webp':p.endsWith('.png')?'image/png':'image/jpeg'}
async function sha256(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('')}
export default {async fetch(request,env){
  const url=new URL(request.url),path=url.pathname.replace(/^\//,'');
  try{
    if(request.method==='GET'||request.method==='HEAD'){
      if(path==='stories.json'||path==='api/sync/status'){
        const c=await catalog(env);return json(c.data,200,{'ETag':'"'+c.etag+'"'});
      }
      if(ASSET_PATH.test(path)){
        const o=await env.BUCKET.get(path);
        if(o)return new Response(request.method==='HEAD'?null:o.body,{headers:{'Content-Type':assetType(path),'Cache-Control':'private, max-age=86400','ETag':o.httpEtag,'X-Content-Type-Options':'nosniff'}});
        return staticAsset(path)||new Response('Asset not found',{status:404});
      }
      return staticAsset(path||'index.html')||new Response('Not found',{status:404});
    }
    if(request.method!=='PUT'||!path.startsWith('api/sync/'))return json({error:'Method not allowed'},405);
    if(!authorizedWrite(request))return json({error:'Invalid sync request'},403);
    if(path.startsWith('api/sync/asset/')){
      const key='assets/'+path.slice('api/sync/asset/'.length);
      if(!ASSET_PATH.test(key))return json({error:'Invalid asset key'},400);
      const len=Number(request.headers.get('Content-Length'));
      if(!Number.isFinite(len)||len<1||len>MAX_ASSET)return json({error:'Asset exceeds size limit'},413);
      const expected=request.headers.get('X-Content-SHA256')||'';
      if(!/^[0-9a-f]{64}$/.test(expected))return json({error:'Invalid digest'},400);
      const old=await env.BUCKET.head(key);
      if(old?.customMetadata?.sha256===expected)return json({ok:true,key,sha256:expected,unchanged:true});
      // Asset keys are immutable after their first successful write.
      if(old)return json({error:'Asset key already exists with another digest'},409);
      const bytes=await request.arrayBuffer();
      if(bytes.byteLength!==len||await sha256(bytes)!==expected)return json({error:'Digest mismatch'},400);
      const h=new Uint8Array(bytes),pdf=key.endsWith('.pdf');
      if(pdf&&new TextDecoder().decode(h.slice(0,5))!=='%PDF-')return json({error:'Not a PDF'},400);
      if(key.endsWith('.webp')&&(new TextDecoder().decode(h.slice(0,4))!=='RIFF'||new TextDecoder().decode(h.slice(8,12))!=='WEBP'))return json({error:'Not WebP'},400);
      const written=await env.BUCKET.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:assetType(key)},customMetadata:{sha256:expected}});
      if(!written){const after=await env.BUCKET.head(key);if(after?.customMetadata?.sha256!==expected)return json({error:'Concurrent asset conflict'},409)}
      return json({ok:true,key,sha256:expected});
    }
    if(path==='api/sync/catalog'){
      const len=Number(request.headers.get('Content-Length'));
      if(!Number.isFinite(len)||len<1||len>2_000_000)return json({error:'Catalog too large'},413);
      const data=await request.json();
      if(!validCatalog(data))return json({error:'Catalog validation failed'},400);
      const prior=await catalog(env),match=request.headers.get('If-Match');
      if(match!==('"'+prior.etag+'"'))return json({error:'Catalog changed; read it again before retry'},412);
      const keys=new Set(data.stories.flatMap(s=>[...s.images,...s.zoomImages,...(s.pdf?[s.pdf]:[])]));
      // Check all references before switching the manifest; do not expose partial ingestion.
      const all=[...keys];
      for(let i=0;i<all.length;i+=16){
        const chunk=all.slice(i,i+16),ok=await Promise.all(chunk.map(k=>STATIC[k]?true:env.BUCKET.head(k)));
        if(ok.some(x=>!x))return json({error:'Referenced asset missing',key:chunk[ok.findIndex(x=>!x)]},422);
      }
      const opts=prior.etag==='baseline'?{etagDoesNotMatch:'*'}:{etagMatches:prior.etag};
      const saved=await env.BUCKET.put(CATALOG_KEY,JSON.stringify(data),{onlyIf:opts,httpMetadata:{contentType:'application/json'}});
      if(!saved)return json({error:'Concurrent catalog update'},412);
      return json({ok:true,count:data.stories.length,syncedAt:data.syncedAt},200,{'ETag':saved.httpEtag});
    }
    return json({error:'Not found'},404);
  }catch(e){console.error('OCB feed request failed',path,e?.message);return json({error:'Request failed'},500)}
}};
