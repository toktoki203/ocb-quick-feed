#!/usr/bin/env python3
"""Build the dependency-free Worker. Originals/high-res live in R2, not the Worker bundle."""
from pathlib import Path
import base64,json,shutil,datetime
root=Path(__file__).resolve().parent.parent
dist=root/'dist';output=dist/'server';output.mkdir(exist_ok=True)
src=dist/'stories.json'
stories=json.loads(src.read_text())
data={}
for p,typ in [('index.html','text/html; charset=utf-8'),('app.js','text/javascript; charset=utf-8'),('styles.css','text/css; charset=utf-8')]:
 data[p]={'type':typ,'data':base64.b64encode((dist/p).read_bytes()).decode()}
for s in stories:
 for p in s['images']:
  data[p]={'type':'image/webp','data':base64.b64encode((dist/p).read_bytes()).decode()}
base={'sourceFolderId':'1hW81cCvQUV0xPxGCXAjIQ_tRuc-DgIzm','syncedAt':None,'stories':stories}
head='const STATIC='+json.dumps(data,separators=(',',':'))+';\nconst BASE_CATALOG='+json.dumps(base,ensure_ascii=False,separators=(',',':'))+';\n'
(output/'index.js').write_text(head+(root/'worker/index.js').read_text())
(dest:=dist/'.openai').mkdir(exist_ok=True)
shutil.copy2(root/'.openai/hosting.json',dest/'hosting.json')
print('Worker bundle', (output/'index.js').stat().st_size,'bytes with',len(stories),'baseline stories')
