/* Royal Office: files, saving and the shared helpers. Everything stays in this browser. */
const $=id=>document.getElementById(id);
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
let cur=null,timer=null,dirty=false;
const KEY='royal-office';
const load=()=>{try{return JSON.parse(localStorage.getItem(KEY)||'[]')}catch{return[]}};
let files=load();
const persist=()=>localStorage.setItem(KEY,JSON.stringify(files));
const TYPES={};/* doc, sheet and slides register here */

/* pictures are only ever kept as data inside the file: a remote address is dropped */
DOMPurify.addHook('afterSanitizeAttributes',n=>{if(n.nodeName==='IMG'&&!/^data:image\/(png|jpe?g|gif);/i.test(n.getAttribute('src')||''))n.remove()});
DOMPurify.addHook('afterSanitizeAttributes',n=>{if(n.nodeName==='A'&&n.hasAttribute('href')&&!/^(https?:|mailto:|tel:)/i.test(n.getAttribute('href')))n.removeAttribute('href')});
const clean=h=>DOMPurify.sanitize(h,{ALLOWED_TAGS:['p','div','br','h1','h2','h3','b','strong','i','em','u','s','strike','ul','ol','li','span','font','img','table','thead','tbody','tr','td','th','a','sup'],ALLOWED_ATTR:['style','align','color','face','size','src','width','alt','href']});

/* shrink a picture so that it fits in the browser's storage */
function shrink(blob,max=1000){return new Promise((ok,no)=>{const reader=new FileReader();reader.onerror=no;reader.onload=()=>{const img=new Image();img.onerror=no;img.onload=()=>{
 const k=Math.min(1,max/Math.max(img.width,img.height)),c=el('canvas',{width:Math.max(1,Math.round(img.width*k)),height:Math.max(1,Math.round(img.height*k))}),g=c.getContext('2d');
 const png=/png|gif/.test(blob.type)&&blob.size<300000;if(!png){g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height)}g.drawImage(img,0,0,c.width,c.height);
 ok({src:c.toDataURL(png?'image/png':'image/jpeg',0.82),w:c.width,h:c.height})};img.src=reader.result};reader.readAsDataURL(blob)})}
let pictureDone=null;
function choosePicture(done){pictureDone=done;$('picture').value='';$('picture').click()}

const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
function create(type,data,title=''){const f={id:newId(),type,title,data:data||TYPES[type].blank(),updated:Date.now()};show(f);changed()}
function renderList(){
 const q=$('search').value.trim().toLowerCase(),list=$('list');list.textContent='';
 const words=f=>(f.title+' '+JSON.stringify(f.data,(k,v)=>typeof v==='string'&&v.startsWith('data:')?'':v)).replace(/data:image[^"\\]*/g,'').toLowerCase();
 const found=files.filter(f=>visible(f)&&(!q||words(f).includes(q))).sort((a,b)=>b.updated-a.updated);
 if(!found.length)list.textContent=files.length?'No file matches.':'No files yet. Create one above.';
 for(const f of found){
  const open=el('button',{className:'open',textContent:f.title||'Untitled',onclick:()=>show(f)},el('small',{textContent:TYPES[f.type].name+' · '+new Date(f.updated).toLocaleString()}));
  const copy=btn('Copy',()=>{files.push({type:f.type,data:structuredClone(f.data),id:newId(),title:(f.title||'Untitled')+' copy',updated:Date.now()});try{persist()}catch{files.pop();alert('Storage is full.')}renderList()});
  const del=el('button',{textContent:'Delete'});
  del.onclick=()=>{if(del.textContent==='Delete'){del.textContent='Tap again';setTimeout(()=>del.textContent='Delete',3000);return}
   if(mine(f))call('DELETE','/api/account/office/'+f.id).then(()=>{files=files.filter(x=>x!==f);online=online.filter(x=>x.id!==f.id);persist();renderList()}).catch(e=>alert(e.message));
   else{files=files.filter(x=>x!==f);persist();renderList()}};
  list.append(el('div',{className:'doc'},open,...cloudButtons(f),copy,del));
 }
 onlineRows(list,q);
}
function status(state){$('status').textContent=(cur?TYPES[cur.type].info?.()||'':'')+state}
function changed(){dirty=true;status('Saving…');clearTimeout(timer);timer=setTimeout(save,600)}
function save(){
 clearTimeout(timer);if(!cur||!dirty)return true;
 cur.title=$('title').value;TYPES[cur.type].collect?.();cur.updated=Date.now();
 if(!files.includes(cur))files.push(cur);
 try{persist();dirty=false;status('Saved');sync();return true}catch{status('Not saved: storage is full. Download this file now.');return false}
}
function btn(label,fn,cls){const b=el('button',{type:'button',textContent:label,onclick:fn,className:cls||''});b.onmousedown=e=>e.preventDefault();return b}
function pick(label,options,fn){const s=el('select',{ariaLabel:label});s.append(el('option',{value:'',textContent:label}));for(const [v,t] of options)s.append(el('option',{value:v,textContent:t}));s.onchange=()=>{const v=s.value;s.value='';if(v)fn(v)};return s}
function colour(label,value,fn){const i=el('input',{type:'color',value,ariaLabel:label});i.onchange=()=>fn(i.value);return el('label',{},label,i)}
function show(f){
 cur=f;dirty=false;$('title').value=f.title;$('home').hidden=true;$('editor').hidden=false;$('back').hidden=false;
 for(const [t,v] of [['doc','docview'],['sheet','sheetview'],['slides','slideview']])$(v).hidden=t!==f.type;
 $('bar').textContent='';$('tools').textContent='';
 TYPES[f.type].open();
 status('Saved');
}
/* PDF: the browser's own "Save as PDF" keeps every character, the naira sign included */
function fillPrint(){const a=$('printarea');a.textContent='';$('pagecss')?.remove();if(cur)TYPES[cur.type].print(a)}
function pdf(){save();fillPrint();document.title=$('title').value||'Royal Office';print();document.title='Royal Office'}
function fileName(){return $('title').value.replace(/[^\p{L}\p{N} _.-]/gu,'').trim()||TYPES[cur.type].name}
async function out(ext,make){
 try{save();const name=fileName()+'.'+ext;
  const url=URL.createObjectURL(await make()),a=el('a',{href:url,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
 catch(e){console.error(e);status('Download failed. Please try again.')}
}
