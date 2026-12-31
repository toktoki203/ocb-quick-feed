#!/usr/bin/env python3
"""Prepare and publish a Drive snapshot using authorized downloads, never Google credentials.

Workflow: list recursively using the connected Drive app; provide complete metadata as
a JSON list of {id,title,mime_type,modified_time,display_url,local_path?}. local_path
is required only for new/changed supported files. A complete scan is mandatory.
Read current catalog and ETag from the private Site first. Prepare offline, then send
immutable assets and atomically switch the catalog with If-Match. Token via stdin only.
"""
from __future__ import annotations
import argparse, datetime, hashlib, io, json, os, re, sys, unicodedata, urllib.request, urllib.error
from pathlib import Path
import ssl
from PIL import Image,ImageOps
import fitz

ROOT=Path(__file__).resolve().parent.parent
FOLDER='1hW81cCvQUV0xPxGCXAjIQ_tRuc-DgIzm'
SITE='https://ocb-quick-feed-mind.tedros-mind-6467.chatgpt.site'
MIMES={'application/pdf','image/jpeg','image/png','image/webp'}
def norm(s):return ''.join(c for c in unicodedata.normalize('NFD',s.lower().replace('đ','d')) if unicodedata.category(c)!='Mn')
def category(t):
    n=norm(t)
    for k,v in [(('omni','qr'),'OCB OMNI'),(('tien gui','tiet kiem','huy dong','tich luy'),'Tiền gửi & Bảo hiểm'),(('the','mastercard','visa'),'Thẻ'),(('vay','tin dung','loan'),'Vay/Tín dụng'),(('lead','ban hang'),'Kỹ năng bán hàng'),(('uu tien','priority'),'Khách hàng Ưu tiên'),(('lai suat','chinh sach'),'Chính sách/Lãi suất')]:
        if any(x in n for x in k):return v
    return 'Thông báo khác'
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00','Z')
def request(path,token,method='GET',data=None,extra=None):
    headers={'OAI-Sites-Authorization':'Bearer '+token}
    if method=='PUT':headers['X-OCB-Sync']='1'
    if extra:headers.update(extra)
    context=ssl.create_default_context(cafile=os.getenv('SSL_CERT_FILE') or None)
    req=urllib.request.Request(SITE+path,data=data,method=method,headers=headers)
    with urllib.request.urlopen(req,timeout=90,context=context) as r:
        return (r.read(),dict(r.headers))
def prepare(meta,prior,work):
    if meta.get('complete') is not True or meta.get('sourceFolderId')!=FOLDER:raise ValueError('Complete source folder scan required')
    previous={s['driveId']:s for s in prior['stories']}
    found={};assets=work/'assets';assets.mkdir(parents=True,exist_ok=True)
    for f in meta['files']:
        if f.get('mime_type') not in MIMES:continue
        fid=f['id'];rev=f['modified_time'];name=f['title']
        if not re.fullmatch(r'[\w-]{1,120}',fid,flags=re.ASCII) or not rev or not f.get('display_url'):raise ValueError('Invalid Drive metadata')
        if fid in found:continue
        old=previous.get(fid)
        if old and old.get('modifiedTime')==rev:
            found[fid]=old;continue
        path=Path(f['local_path'])
        if not path.is_file() or path.stat().st_size>25_000_000:raise ValueError('Unreadable or oversized source: '+name)
        digest=hashlib.sha256(path.read_bytes()).hexdigest()[:20];prefix='drive-'+fid+'-'+digest
        original=old['id'] if old else 'd-'+fid
        title=unicodedata.normalize('NFC',Path(name).stem).replace('_',' ')
        thumbs=[];hi=[];pdf=None
        def convert(im,idx):
            im=ImageOps.exif_transpose(im).convert('RGB')
            for label,maxdim,quality,out in [('',1350,80,thumbs),('-zoom',2400,88,hi)]:
                copy=im.copy();copy.thumbnail((maxdim,maxdim))
                key=prefix+f'-{idx}'+label+'.webp';copy.save(assets/key,'WEBP',quality=quality,method=5);out.append('assets/'+key)
        if f['mime_type']=='application/pdf':
            doc=fitz.open(path)
            if not 1<=len(doc)<=300:raise ValueError('PDF page limit: '+name)
            for i,page in enumerate(doc):
                scale=min(3,2400/max(page.rect.width,page.rect.height))
                pix=page.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False)
                convert(Image.frombytes('RGB',(pix.width,pix.height),pix.samples),i)
            doc.close();key=prefix+'.pdf';(assets/key).write_bytes(path.read_bytes());pdf='assets/'+key
        else:
            with Image.open(path) as im:convert(im,0)
        found[fid]={'id':original,'driveId':fid,'modifiedTime':rev,'category':category(title),'title':title,'subtitle':title,'tag':'Đồng bộ Drive','status':'Cần rà soát nội dung','bullets':[],'note':'Ấn phẩm mới hoặc đã thay đổi. Vui lòng đọc tài liệu gốc và xác nhận điều kiện/hiệu lực trước khi tư vấn.','script':None,'url':f['display_url'],'pages':len(thumbs),'images':thumbs,'zoomImages':hi,'pdf':pdf}
    return {'sourceFolderId':FOLDER,'syncedAt':now(),'stories':sorted(found.values(),key=lambda s:s['modifiedTime'],reverse=True)}
def upload_asset(path,token):
    body=path.read_bytes();digest=hashlib.sha256(body).hexdigest()
    response,_=request('/api/sync/asset/'+path.name,token,'PUT',body,{'Content-Type':'application/octet-stream','X-Content-SHA256':digest})
    if json.loads(response).get('sha256')!=digest:raise RuntimeError('Failed asset verification: '+path.name)
def publish(catalog,assets,token,etag):
    for p in assets.iterdir():
        if p.is_file():upload_asset(p,token)
    body=json.dumps(catalog,ensure_ascii=False,separators=(',',':')).encode()
    result,_=request('/api/sync/catalog',token,'PUT',body,{'Content-Type':'application/json','If-Match':etag})
    ack=json.loads(result)
    if not ack.get('ok'):raise RuntimeError('Catalog not published')
    visible,_=request('/api/sync/status',token)
    if json.loads(visible)!=catalog:raise RuntimeError('Readback mismatch')
    print('Verified',ack['count'],'stories; syncedAt',ack['syncedAt'])
def main():
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['read','seed','prepare','publish']);p.add_argument('--work',type=Path,default=ROOT/'.sync-work');p.add_argument('--metadata',type=Path);p.add_argument('--prior',type=Path);a=p.parse_args();a.work.mkdir(parents=True,exist_ok=True)
    if a.mode=='prepare':
        if not a.prior or not a.metadata:raise SystemExit('--metadata and --prior required')
        c=prepare(json.loads(a.metadata.read_text()),json.loads(a.prior.read_text()),a.work);(a.work/'catalog.json').write_text(json.dumps(c,ensure_ascii=False,indent=2));print('Prepared',len(c['stories']),'stories');return
    token=sys.stdin.readline().strip()
    if not token:raise SystemExit('Missing short-lived Site service token via stdin')
    raw,headers=request('/api/sync/status',token);etag=next(v for k,v in headers.items() if k.lower()=='etag');prior=json.loads(raw)
    if a.mode=='read':
        (a.work/'prior.json').write_bytes(raw);(a.work/'etag.txt').write_text(etag);print('Read',len(prior['stories']),'stories',etag);return
    if a.mode=='seed':
        if etag!='"baseline"':raise SystemExit('Already initialized; no seed overwrite')
        # Seed exact checked-in images, zoom images and PDFs before exposing catalog.
        c={'sourceFolderId':FOLDER,'syncedAt':now(),'stories':json.loads((ROOT/'dist/stories.json').read_text())};publish(c,ROOT/'dist/assets',token,etag)
    else:
        if (a.work/'etag.txt').read_text()!=etag:raise SystemExit('Catalog changed; re-read and prepare from latest version')
        publish(json.loads((a.work/'catalog.json').read_text()),a.work/'assets',token,etag)
if __name__=='__main__':
    try:main()
    except urllib.error.HTTPError as e:print('HTTP',e.code,e.read().decode(errors='replace')[:300],file=sys.stderr);sys.exit(1)
