'use strict';
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const icon=n=>`<svg aria-hidden="true"><use href="#${n}"/></svg>`;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const storage={get(k){try{return JSON.parse(localStorage.getItem(k))||[]}catch{return[]}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const saved=new Set(storage.get('ocb-saved-v1')), read=new Set(storage.get('ocb-read-v1')), pageMemory=new Map();
const THEME_KEY='ocb-theme-v1';
const feed=$('#feed');
let stories=[], visible=[], current=null, activeArticle=null, filter='Tất cả', savedOnly=false;
let dragging=false, suppressClickUntil=0, syncMeta=null;
let menuSaved=false, menuUnread=false, unreadOnly=false, menuFilter='Tất cả', settleTimer, raf=0, resizeTimer, viewerStory=null, viewerPage=0, zoom=1, zoomRequest=0;
const motion=()=>matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth';
function getTheme(){
  const currentTheme=document.documentElement.dataset.theme;
  if(currentTheme==='light'||currentTheme==='dark')return currentTheme;
  try{return localStorage.getItem(THEME_KEY)==='light'?'light':'dark'}catch{return'dark'}
}
function applyTheme(mode,notify=false){
  const theme=mode==='light'?'light':'dark';
  document.documentElement.dataset.theme=theme;
  try{localStorage.setItem(THEME_KEY,theme)}catch{}
  const meta=$('meta[name="theme-color"]');
  if(meta)meta.setAttribute('content',theme==='light'?'#007b4b':'#071813');
  const btn=$('#themeToggle');
  if(btn){
    const isLight=theme==='light';
    btn.setAttribute('aria-pressed',String(isLight));
    btn.setAttribute('aria-label',isLight?'Chuyển sang giao diện tối':'Chuyển sang giao diện sáng');
    btn.title=isLight?'Chuyển sang giao diện tối':'Chuyển sang giao diện sáng';
    const use=$('use',btn);
    if(use)use.setAttribute('href',isLight?'#moon':'#sun');
  }
  if(notify)toast(theme==='light'?'Đã chuyển giao diện sáng':'Đã chuyển giao diện tối');
}
applyTheme(getTheme(),false);
function toast(s){
  const d=$('dialog[open] .dialog-status');
  if(d){d.textContent=s;return}
  const t=$('#toast');t.textContent=s;t.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.remove('show'),2300);
}
function articleStory(a){return stories.find(s=>s.id===a?.dataset.id)}
function pageOf(a){const el=$('.pages',a);return Math.max(0,Math.min(el.children.length-1,Math.round(el.scrollLeft/Math.max(1,el.clientWidth))))}
function setPage(a,p,behavior='auto'){
  const el=$('.pages',a);p=Math.max(0,Math.min(el.children.length-1,p));el.scrollTo({left:p*el.clientWidth,behavior});
  if(behavior==='auto')updatePage(a,p);
}
function updatePage(a,p){
  $('.current-page',a).textContent=p+1;
  $$('.page-dots button',a).forEach((b,i)=>{b.classList.toggle('active',i===p);b.setAttribute('aria-current',i===p?'true':'false')});
  if(a===activeArticle)pageMemory.set(a.dataset.id,p);
}
function syncActions(){
  const s=current;
  $$('[data-current]').forEach(b=>b.disabled=!s);
  const save=$('#saveButton'), mark=$('#readButton'), isSaved=!!s&&saved.has(s.id), isRead=!!s&&read.has(s.id);
  save.setAttribute('aria-pressed',isSaved);save.setAttribute('aria-label',isSaved?'Bỏ lưu bản tin':'Lưu bản tin');$('span',save).textContent=isSaved?'Đã lưu':'Lưu';
  mark.setAttribute('aria-pressed',isRead);mark.setAttribute('aria-label',isRead?'Bỏ đánh dấu đã đọc':'Đánh dấu đã đọc');
  $('#savedCount').textContent=saved.size;
}
function setActive(a){
  if(!a||!feed.contains(a))return;
  if(a!==activeArticle){
    if(activeArticle&&feed.contains(activeArticle)){activeArticle.classList.remove('is-current');activeArticle.setAttribute('aria-hidden','true');activeArticle.inert=true}
    activeArticle=a;current=articleStory(a);a.classList.add('is-current');a.removeAttribute('aria-hidden');a.inert=false;
    const p=pageMemory.get(current.id)||0;setPage(a,p);
    $$('.page img',a).forEach(img=>img.loading='eager');
  }
  const i=visible.indexOf(current);
  $('#feedCounter').textContent=`Tin ${i+1}/${visible.length}`;
  $('#progress').style.width=((i+1)/visible.length*100)+'%';
  syncActions();
}
function card(s,clone=''){
  const p=Math.min(pageMemory.get(s.id)||0,s.pages-1);
  return `<article class="story" data-id="${esc(s.id)}" data-clone="${clone}" aria-label="${esc(s.subtitle)}" aria-hidden="true" inert>
    <div class="story-meta"><span class="category-tag">${esc(s.category)}</span><span class="meta-pages">Trang <b class="current-page">${p+1}</b> / ${s.pages}</span></div>
    <div class="media-area"><div class="pages" aria-label="Các trang bản tin ${esc(s.subtitle)}" tabindex="0">
      ${s.images.map((src,i)=>`<div class="page"><img src="${esc(src)}" alt="${esc(s.subtitle)}, trang ${i+1}" loading="lazy" decoding="async" data-page="${i}" draggable="false"><button class="expand-button" data-action="zoom" data-page="${i}" aria-label="Phóng to trang ${i+1}">${icon('expand')}</button></div>`).join('')}
    </div></div>
    <div class="story-caption"><div class="page-nav">${s.pages>1?`<div class="page-dots" aria-label="Chọn trang">${s.images.map((_,i)=>`<button data-action="page" data-page="${i}" class="${i===p?'active':''}" aria-current="${i===p}" aria-label="Xem trang ${i+1}"></button>`).join('')}</div><span class="hint">Vuốt ngang xem trang</span>`:'<span class="hint">Vuốt lên xem tin tiếp</span>'}</div><h2>${esc(s.subtitle)}</h2><div class="caption-bottom"><span class="status-label ${s.status==='Cần rà soát nội dung'?'review':''}">${esc(s.status)}</span><button data-action="detail" aria-label="Nắm nhanh nội dung">Nắm nhanh</button></div></div>
  </article>`;
}
function original(id){return $$('.story',feed).find(a=>a.dataset.id===id&&!a.dataset.clone)}
function render(id){
  clearTimeout(settleTimer);cancelAnimationFrame(raf);raf=0;
  visible=stories.filter(s=>(filter==='Tất cả'||s.category===filter)&&(!savedOnly||saved.has(s.id))&&(!unreadOnly||!read.has(s.id)));
  activeArticle=null;current=null;
  if(!visible.length){feed.innerHTML='<div class="empty">Chưa có bản tin trong mục này.<button data-action="all">Khám phá tất cả</button></div>';$('#feedCounter').textContent='0 / 0';$('#progress').style.width='0';syncActions();return}
  // Two boundary copies keep the native vertical scroll continuous with a bounded DOM.
  feed.innerHTML=(visible.length>1?card(visible.at(-1),'before'):'')+visible.map(s=>card(s)).join('')+(visible.length>1?card(visible[0],'after'):'');
  $$('.pages',feed).forEach(el=>el.addEventListener('scroll',()=>{const a=el.closest('.story');updatePage(a,pageOf(a))},{passive:true}));
  const target=original(id)||original(visible[0].id);
  feed.scrollTop=target.offsetTop;setActive(target);
}
function nearest(){
  if(!visible.length)return null;
  const articles=$$('.story',feed), index=Math.round(feed.scrollTop/Math.max(1,feed.clientHeight));
  return articles[Math.max(0,Math.min(articles.length-1,index))];
}
function settle(){
  if(dragging)return;
  clearTimeout(settleTimer);
  const a=nearest();
  if(!a)return;
  setActive(a);
  if(a.dataset.clone){
    const target=original(a.dataset.id);
    if(target){feed.scrollTop=target.offsetTop;setActive(target)}
  }
}
feed.addEventListener('scroll',()=>{
  if(dragging)return;
  if(!raf)raf=requestAnimationFrame(()=>{raf=0;const a=nearest();if(a)setActive(a)});
  clearTimeout(settleTimer);settleTimer=setTimeout(settle,180);
},{passive:true});
if('onscrollend' in feed)feed.addEventListener('scrollend',settle,{passive:true});
function move(n){
  if(!activeArticle||visible.length<2)return;
  const a=$$('.story',feed);let i=a.indexOf(activeArticle)+n;
  if(i<0||i>=a.length){settle();i=a.indexOf(activeArticle)+n}
  if(a[i])feed.scrollTo({top:a[i].offsetTop,behavior:motion()});
}
function showMenu(){
  menuSaved=savedOnly;menuUnread=unreadOnly;menuFilter=filter;$('#search').value='';renderMenu();$('#menuDialog').showModal();
}
function renderMenu(){
  $('#allTab').setAttribute('aria-pressed',!menuSaved&&!menuUnread);$('#unreadTab').setAttribute('aria-pressed',menuUnread);$('#savedTab').setAttribute('aria-pressed',menuSaved);$('#savedCount').textContent=saved.size;
  const query=$('#search').value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
  const list=stories.filter(s=>(!menuSaved||saved.has(s.id))&&(!menuUnread||!read.has(s.id)));
  const cats=['Tất cả',...new Set(list.map(s=>s.category))];
  $('#categories').innerHTML=cats.map(c=>`<button class="${c===menuFilter?'active':''}" data-category="${esc(c)}">${c==='Tất cả'?'Tất cả nhóm':esc(c)}</button>`).join('');
  const items=list.filter(s=>(menuFilter==='Tất cả'||s.category===menuFilter)&&`${s.title} ${s.subtitle} ${s.category}`.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().includes(query));
  $('#resultCount').textContent=`${items.length} bản tin`;
  $('#storyList').innerHTML=items.length?items.map(s=>`<button class="list-item" data-story="${esc(s.id)}"><img src="${esc(s.images[0])}" alt="" loading="lazy"><div><b>${esc(s.subtitle)}</b><span>${esc(s.category)} · ${s.pages} trang${read.has(s.id)?' · Đã đọc':''}</span></div>${icon('chevron')}</button>`).join(''):'<p class="empty">Chưa có bản tin phù hợp.</p>';
}
function selectFeed(cat,id){filter=cat;savedOnly=menuSaved;unreadOnly=menuUnread;$('#menuDialog').close();render(id)}
$('#categories').addEventListener('click',e=>{const b=e.target.closest('[data-category]');if(b)selectFeed(b.dataset.category)});
$('#storyList').addEventListener('click',e=>{const b=e.target.closest('[data-story]');if(b)selectFeed(menuFilter,b.dataset.story)});
$('#search').addEventListener('input',renderMenu);
function showDetail(s){
  $('#detailContent').innerHTML=`<span class="detail-tag">${esc(s.category)} · ${esc(s.status)}</span><h3 class="detail-title">${esc(s.subtitle)}</h3><ul class="detail-bullets">${s.bullets.map(b=>`<li>${esc(b)}</li>`).join('')}</ul><p class="note">${esc(s.note)}</p>
    ${s.script?`<div class="script-box"><b>Gợi ý lời thoại tư vấn</b><p>${esc(s.script)}</p><button data-action="copy-script" data-story="${esc(s.id)}">${icon('copy')}Sao chép lời thoại</button></div>`:''}
    <div class="detail-links"><a href="${esc(s.url)}" target="_blank" rel="noopener">${icon('doc')}Tài liệu gốc</a><button data-action="download" data-story="${esc(s.id)}">${icon('download')}Tải ảnh trang</button>${s.pdf?`<a href="${esc(s.pdf)}" download>${icon('download')}Tải PDF</a>`:''}<button data-action="zalo" data-story="${esc(s.id)}">${icon('download')}Thẻ Zalo 4:5</button></div><p class="dialog-status" role="status"></p><p class="sheet-footnote">Hiệu lực hiện tại chưa được đối soát với thông báo thay thế.</p>`;
  $('#detailDialog').showModal();
}
const zoomImage=$('#zoomImage'), zoomScroll=$('#zoomScroll');
function fitViewer(n,center){
  zoom=Math.max(1,Math.min(3,n));$('#zoomRange').value=zoom;$('#zoomValue').textContent=Math.round(zoom*100)+'%';
  if(!zoomImage.naturalWidth||!zoomScroll.clientWidth)return;
  const oldWidth=zoomImage.offsetWidth,oldHeight=zoomImage.offsetHeight,oldLeft=zoomImage.offsetLeft,oldTop=zoomImage.offsetTop;
  const rect=zoomScroll.getBoundingClientRect(),cx=center?center.x-rect.left:rect.width/2,cy=center?center.y-rect.top:rect.height/2;
  const rx=oldWidth?Math.max(0,Math.min(1,(zoomScroll.scrollLeft+cx-oldLeft)/oldWidth)):.5;
  const ry=oldHeight?Math.max(0,Math.min(1,(zoomScroll.scrollTop+cy-oldTop)/oldHeight)):.5;
  const ratio=zoomImage.naturalWidth/zoomImage.naturalHeight;
  const width=Math.min(zoomScroll.clientWidth,zoomScroll.clientHeight*ratio)*zoom,height=width/ratio;
  zoomImage.style.width=width+'px';zoomImage.style.height=height+'px';
  zoomImage.style.marginLeft=Math.max(0,(zoomScroll.clientWidth-width)/2)+'px';
  zoomImage.style.marginTop=Math.max(0,(zoomScroll.clientHeight-height)/2)+'px';
  zoomScroll.scrollLeft=zoomImage.offsetLeft+rx*width-cx;zoomScroll.scrollTop=zoomImage.offsetTop+ry*height-cy;
}
function updateViewer(){
  const s=viewerStory;if(!s)return;
  const req=++zoomRequest;zoom=1;
  $('#viewerTitle').textContent=s.subtitle;$('#viewerPage').textContent=`Trang ${viewerPage+1} / ${s.pages}`;
  zoomImage.alt=`${s.subtitle} — trang ${viewerPage+1}`;
  $('#viewerPrev').disabled=viewerPage===0;$('#viewerNext').disabled=viewerPage===s.pages-1;
  const preview=s.images[viewerPage],hi=s.zoomImages?.[viewerPage]||preview;
  zoomImage.onload=()=>{if(req===zoomRequest)fitViewer(zoom)};
  zoomImage.src=preview;fitViewer(1);zoomScroll.scrollTo(0,0);
  if(hi!==preview){const img=new Image();img.onload=()=>{if(req===zoomRequest&&$('#imageDialog').open)zoomImage.src=hi};img.src=hi}
}
function openViewer(s,p){viewerStory=s;viewerPage=p;$('#imageDialog').showModal();updateViewer()}
function changeViewerPage(delta){if(!viewerStory)return;const next=viewerPage+delta;if(next>=0&&next<viewerStory.pages){viewerPage=next;pageMemory.set(viewerStory.id,next);if(activeArticle?.dataset.id===viewerStory.id)setPage(activeArticle,next);updateViewer()}}
$('#zoomRange').addEventListener('input',e=>fitViewer(Number(e.target.value)));
zoomImage.addEventListener('dblclick',e=>{e.preventDefault();fitViewer(zoom>1?1:2,{x:e.clientX,y:e.clientY})});
$('#viewerPrev').onclick=()=>changeViewerPage(-1);$('#viewerNext').onclick=()=>changeViewerPage(1);
let pinch=null,single=null,lastTap=0;
const dist=(a,b)=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
zoomScroll.addEventListener('touchstart',e=>{if(e.touches.length===2){pinch={distance:dist(...e.touches),zoom};single=null;lastTap=0}else if(e.touches.length===1)single={x:e.touches[0].clientX,y:e.touches[0].clientY,time:Date.now()}},{passive:true});
zoomScroll.addEventListener('touchmove',e=>{if(e.touches.length===2&&pinch){if(e.cancelable)e.preventDefault();const [a,b]=e.touches;fitViewer(pinch.zoom*dist(a,b)/Math.max(1,pinch.distance),{x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2})}},{passive:false});
zoomScroll.addEventListener('touchend',e=>{if(pinch){if(!e.touches.length)pinch=null;return}if(!single||e.touches.length)return;const t=e.changedTouches[0],dx=t.clientX-single.x,dy=t.clientY-single.y;
  if(zoom===1&&Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.4){changeViewerPage(dx<0?1:-1);lastTap=0}
  else if(Math.abs(dx)<15&&Math.abs(dy)<15&&Date.now()-single.time<300){if(Date.now()-lastTap<320){if(e.cancelable)e.preventDefault();fitViewer(zoom>1?1:2,{x:t.clientX,y:t.clientY});lastTap=0}else lastTap=Date.now()}
  single=null;
},{passive:false});
zoomScroll.addEventListener('touchcancel',()=>{pinch=null;single=null});
async function copyText(text){try{await navigator.clipboard.writeText(text);toast('Đã sao chép')}catch{const t=document.createElement('textarea');t.value=text;($('dialog[open]')||document.body).append(t);t.select();try{document.execCommand('copy');toast('Đã sao chép')}catch{toast('Trình duyệt chưa cho phép sao chép')}t.remove()}}
function linkTo(s){const u=new URL(location.href);u.hash=s.id;return u.href}
async function share(s){try{if(navigator.share)await navigator.share({title:s.subtitle,text:'OCB Quick Feed · '+s.subtitle,url:linkTo(s)});else await copyText(linkTo(s))}catch(e){if(e.name!=='AbortError')await copyText(linkTo(s))}}
function saveBlob(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)}
async function downloadImage(s,p){try{const res=await fetch(s.images[p]);if(!res.ok)throw Error();saveBlob(await res.blob(),`${s.id}-trang-${p+1}.webp`);toast('Đã chuẩn bị ảnh để tải')}catch{toast('Chưa tải được ảnh. Anh chị thử lại nhé.')}}
function wrapText(ctx,text,x,y,maxWidth,lineHeight){const words=text.split(' ');let line='';for(const word of words){const test=line?line+' '+word:word;if(ctx.measureText(test).width>maxWidth&&line){ctx.fillText(line,x,y);y+=lineHeight;line=word}else line=test}ctx.fillText(line,x,y);return y+lineHeight}
async function zalo(s){try{const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;const c=canvas.getContext('2d');c.fillStyle='#f4f8f1';c.fillRect(0,0,1080,1350);c.fillStyle='#007b4b';c.fillRect(0,0,1080,168);c.fillStyle='#fff';c.font='bold 49px Arial';c.fillText('OCB  /  QUICK FEED',65,87);c.font='26px Arial';c.fillText(s.category,65,133);c.fillStyle='#d9af42';c.fillRect(65,205,65,7);c.fillStyle='#123b29';c.font='bold 56px Arial';let y=wrapText(c,s.title,65,279,950,67)+30;c.font='32px Arial';for(const b of s.bullets){c.fillStyle='#00814c';c.beginPath();c.arc(77,y-10,6,0,Math.PI*2);c.fill();c.fillStyle='#244535';y=wrapText(c,b,105,y,895,44)+27}c.fillStyle='#667d69';c.font='24px Arial';wrapText(c,s.note,65,Math.max(y+15,1060),950,33);c.fillStyle='#007b4b';c.fillRect(0,1245,1080,105);c.fillStyle='#fff';c.font='23px Arial';c.fillText('NỘI DUNG DÀNH CHO CBBH · ĐỐI CHIẾU TÀI LIỆU GỐC',65,1307);let blob;for(const q of [.9,.8,.7,.6,.5]){blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',q));if(blob&&blob.size<300000)break}if(!blob||blob.size>=300000)throw Error();saveBlob(blob,`OCB-${s.id}-4x5.jpg`);toast('Đã tạo thẻ Zalo 4:5 dưới 300KB')}catch{toast('Chưa tạo được thẻ. Anh chị thử lại nhé.')}}
document.addEventListener('click',async e=>{
  if(Date.now()<suppressClickUntil&&e.target.closest('.feed')){e.preventDefault();return}
  const close=e.target.closest('[data-close]');if(close){close.closest('dialog').close();return}
  const image=e.target.closest('.page img');if(image){openViewer(articleStory(image.closest('.story')),Number(image.dataset.page));return}
  const b=e.target.closest('[data-action]');if(!b)return;
  const s=stories.find(s=>s.id===(b.dataset.story||b.closest('.story')?.dataset.id))||current;
  switch(b.dataset.action){
    case'menu':showMenu();break;
    case'theme':applyTheme(getTheme()==='light'?'dark':'light',true);break;
    case'all':case'saved':case'unread':
      if($('#menuDialog').open){menuSaved=b.dataset.action==='saved';menuUnread=b.dataset.action==='unread';menuFilter='Tất cả';renderMenu()}
      else{savedOnly=b.dataset.action==='saved';unreadOnly=b.dataset.action==='unread';filter='Tất cả';render()}break;
    case'refresh':await loadFeed(true);break;
    case'detail':if(s)showDetail(s);break;
    case'save':if(!s)break;saved.has(s.id)?saved.delete(s.id):saved.add(s.id);storage.set('ocb-saved-v1',[...saved]);if(savedOnly&&!saved.has(s.id))render();syncActions();toast(saved.has(s.id)?'Đã lưu bản tin':'Đã bỏ lưu');break;
    case'read':if(!s)break;read.has(s.id)?read.delete(s.id):read.add(s.id);storage.set('ocb-read-v1',[...read]);syncActions();toast(read.has(s.id)?'Đã đánh dấu đọc':'Đã bỏ đánh dấu đọc');break;
    case'share':if(s)await share(s);break;
    case'download':if(s)await downloadImage(s,pageMemory.get(s.id)||0);break;
    case'zoom':if(s)openViewer(s,Number(b.dataset.page));break;
    case'page':setPage(b.closest('.story'),Number(b.dataset.page),motion());break;
    case'copy-script':if(s?.script)await copyText(s.script);break;
    case'zalo':if(s)await zalo(s);break;
    case'prev':move(-1);break;
    case'next':move(1);break;
  }
});
document.addEventListener('keydown',e=>{if($('dialog[open]')||e.target.matches('input'))return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();move(e.key==='ArrowDown'?1:-1)}
  if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&activeArticle){e.preventDefault();setPage(activeArticle,pageOf(activeArticle)+(e.key==='ArrowRight'?1:-1),motion())}
});
let lastW=0,lastH=0;
if('ResizeObserver' in window)new ResizeObserver(()=>{
  const w=feed.clientWidth,h=feed.clientHeight;if(w===lastW&&h===lastH)return;lastW=w;lastH=h;
  const a=activeArticle,p=current?pageMemory.get(current.id)||0:0;
  clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(a&&feed.contains(a)){feed.scrollTop=a.offsetTop;setPage(a,p);setActive(a)}if($('#imageDialog').open)fitViewer(zoom)},80);
}).observe(feed);
window.addEventListener('hashchange',()=>{const id=decodeURIComponent(location.hash.slice(1));if(stories.some(s=>s.id===id)){filter='Tất cả';savedOnly=false;unreadOnly=false;render(id)}});
function updateSyncLabel(){
  const d=syncMeta?.syncedAt;
  $('#syncLabel').textContent=d?'Drive · '+new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'}).format(new Date(d))+' · '+stories.length+' tin':'Bản lưu gần nhất · '+stories.length+' tin';
}
async function loadFeed(manual=false){
  const old=current?.id;
  try{
    const r=await fetch('stories.json',{cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);
    const data=await r.json(), items=Array.isArray(data)?data:data.stories;
    if(!Array.isArray(items))throw Error('Invalid catalog');
    syncMeta=Array.isArray(data)?null:data;
    stories=items.filter(s=>s.id&&Array.isArray(s.images)&&s.images.length&&s.pages===s.images.length);
    render(old||decodeURIComponent(location.hash.slice(1)));updateSyncLabel();
    if($('#menuDialog').open)renderMenu();
    if(manual)toast('Đã kiểm tra bản tin mới');
  }catch(e){if(stories.length){toast('Chưa cập nhật được. Đang giữ bản tin đã tải.')}else{feed.innerHTML='<div class="empty">Chưa mở được bộ bản tin.<button data-action="refresh">Thử lại</button></div>';syncActions()}}
}
loadFeed();
// A single gesture controls one axis: horizontal page vs vertical bulletin.
// Native mouse/keyboard scrolling remains available; drag capture only on touch/pen.
let gesture=null;
feed.addEventListener('pointerdown',e=>{
  if(e.pointerType==='mouse'||!e.isPrimary||e.target.closest('button,a,input')||!activeArticle)return;
  gesture={id:e.pointerId,x:e.clientX,y:e.clientY,axis:null,article:activeArticle,top:activeArticle.offsetTop,left:$('.pages',activeArticle).scrollLeft,page:pageOf(activeArticle)};
});
feed.addEventListener('pointermove',e=>{
  const g=gesture;if(!g||g.id!==e.pointerId)return;
  const dx=e.clientX-g.x,dy=e.clientY-g.y;
  if(!g.axis&&Math.max(Math.abs(dx),Math.abs(dy))>10){g.axis=Math.abs(dx)>Math.abs(dy)?'x':'y';dragging=true;clearTimeout(settleTimer);cancelAnimationFrame(raf);raf=0;feed.classList.add('dragging');feed.setPointerCapture(e.pointerId)}
  if(!g.axis)return;
  if(g.axis==='x')$('.pages',g.article).scrollLeft=g.left-dx;
  else feed.scrollTop=g.top-dy;
});
function finishGesture(e,cancel=false){
  const g=gesture;if(!g||g.id!==e.pointerId)return;gesture=null;
  if(!g.axis)return;
  suppressClickUntil=Date.now()+360;
  dragging=false;feed.classList.remove('dragging');
  if(g.axis==='x'){
    const d=e.clientX-g.x,threshold=Math.min(60,$('.pages',g.article).clientWidth*.15);
    setPage(g.article,g.page+(cancel||Math.abs(d)<threshold?0:d<0?1:-1),motion());
  }else{
    const d=e.clientY-g.y,threshold=Math.min(70,feed.clientHeight*.12),articles=$$('.story',feed);
    const idx=articles.indexOf(g.article)+(cancel||Math.abs(d)<threshold?0:d<0?1:-1);
    const a=articles[Math.max(0,Math.min(articles.length-1,idx))];
    if(a)feed.scrollTo({top:a.offsetTop,behavior:motion()});
    clearTimeout(settleTimer);settleTimer=setTimeout(settle,280);
  }
}
feed.addEventListener('pointerup',e=>finishGesture(e));
feed.addEventListener('pointercancel',e=>finishGesture(e,true));
