/* Folders, the recycle bin and older copies. Folder and bin marks travel inside the file, so they follow it online. */
const BIN=' bin';let view='';
const inView=(folder,trash)=>view===BIN?!!trash:!trash&&(!view||folder===view);
const FOLDERS='royal-office-folders';
const madeFolders=()=>{try{return JSON.parse(localStorage.getItem(FOLDERS))||[]}catch{return[]}};
const folderNames=()=>[...new Set([...madeFolders(),...files.filter(visible).map(f=>f.data._folder),...online.map(f=>f.folder)].filter(x=>typeof x==='string'&&x))].sort();
function drawFolders(){
 const names=folderNames(),s=el('select',{ariaLabel:'Folder'});
 for(const[v,t] of [['','All files'],...names.map(n=>[n,'📁 '+n]),[BIN,'🗑 Recycle bin']])s.append(el('option',{value:v,textContent:t}));
 s.value=view;if(s.value!==view)view=s.value='';s.onchange=()=>{view=s.value;renderList()};
 $('folders').replaceChildren(s,btn('New folder',()=>{const n=(prompt('Folder name')||'').trim().slice(0,40);if(!n)return;try{localStorage.setItem(FOLDERS,JSON.stringify([...new Set([...madeFolders(),n])]))}catch{}view=n;renderList()}),
  ...(view&&view!==BIN?[btn('Delete folder',()=>{if(!confirm('Delete the folder “'+view+'”? Its files are kept in All files.'))return;const old=view;for(const f of files.filter(f=>visible(f)&&f.data._folder===old))mark(f,'_folder',null);try{localStorage.setItem(FOLDERS,JSON.stringify(madeFolders().filter(n=>n!==old)))}catch{}view='';renderList()})]:[]));
}
/* sets or clears a mark on a file that is not open, and sends it online if the file is kept there */
function mark(f,key,value){
 if(value)f.data[key]=value;else delete f.data[key];f.updated=Date.now();
 try{persist()}catch{alert('Storage is full.')}
 if(isLive(f))liveSync(f).then(refreshOnline);else if(mine(f))upload(f).then(refreshOnline).catch(e=>console.warn(e.message));
}
function fileButtons(f){
 if(f.data._trash)return[btn('Restore',()=>{mark(f,'_trash',null);renderList()}),twice('Delete forever',()=>destroy(f))];
 const copy=btn('Copy',()=>{const data=structuredClone(f.data);delete data._trash;files.push({type:f.type,data,id:newId(),title:(f.title||'Untitled')+' copy',updated:Date.now()});try{persist()}catch{files.pop();alert('Storage is full.')}renderList()});
 const move=pick('Move to…',[[' ','No folder'],...folderNames().map(n=>[n,n])],n=>{mark(f,'_folder',n===' '?null:n);renderList()});
 /* someone else's file that was shared for editing is only removed from this device */
 return[...cloudButtons(f),move,copy,f.together?twice('Remove',()=>destroy(f)):btn('Delete',()=>{mark(f,'_trash',Date.now());renderList()})];
}
function twice(label,fn){const b=btn(label,()=>{if(b.textContent===label){b.textContent='Tap again';setTimeout(()=>b.textContent=label,3000);return}fn()});return b}
function destroy(f){
 const local=()=>{files=files.filter(x=>x!==f);online=online.filter(x=>x.id!==f.id||f.together);try{persist()}catch{}forget(f.id);renderList()};
 if(mine(f)&&!f.together)call('DELETE','/api/account/office/'+f.id).then(local).catch(e=>alert(e.message));else local();
}
/* older copies are kept in this browser's database: at most one every two minutes, 20 for each file */
const db=()=>new Promise((ok,no)=>{const r=indexedDB.open('royal-office-history',1);r.onupgradeneeded=()=>r.result.createObjectStore('versions',{autoIncrement:true}).createIndex('file','file');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const ask=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
async function copies(id){const d=await db(),s=d.transaction('versions').objectStore('versions').index('file'),[keys,list]=await Promise.all([ask(s.getAllKeys(id)),ask(s.getAll(id))]);d.close();return list.map((v,i)=>({...v,key:keys[i]}))}
async function remember(f,now){
 try{const copy={file:f.id,at:Date.now(),title:f.title,json:JSON.stringify(f.data)},old=await copies(f.id),last=old.at(-1);
  if(last&&(last.json===copy.json||!now&&copy.at-last.at<120000))return;
  const d=await db(),s=d.transaction('versions','readwrite').objectStore('versions');await ask(s.add(copy));
  for(const v of old.slice(0,Math.max(0,old.length-19)))s.delete(v.key);d.close()
 }catch(e){console.warn(e)}
}
async function forget(id){try{const list=await copies(id),d=await db(),s=d.transaction('versions','readwrite').objectStore('versions');for(const v of list)s.delete(v.key);d.close()}catch(e){console.warn(e)}}
const gist=json=>(json.replace(/data:image[^"\\]*/g,'').replace(/<[^>]*>/g,' ').match(/"(?:html|title|body|[A-Z]\d+)":"((?:[^"\\]|\\.){1,80})/g)||[]).map(x=>x.slice(x.indexOf(':')+2)).join(' · ').replace(/\\[ntr"]/g,' ').slice(0,90);
async function showHistory(){
 const open=document.querySelector('.history');if(open){open.remove();return}
 save();const f=cur,list=(await copies(f.id).catch(()=>[])).reverse(),box=el('div',{className:'history'},el('p',{textContent:list.length?'Older copies kept on this device:':'No older copies yet. They are kept as you work.'}));
 for(const v of list)box.append(el('div',{},el('span',{textContent:new Date(v.at).toLocaleString()+' — '+(gist(v.json)||'empty')}),btn('Restore',async()=>{
  if(cur!==f)return;TYPES[f.type].collect?.();await remember(f,true);
  const data=JSON.parse(v.json);for(const k of ['_folder','_trash']){delete data[k];if(f.data[k])data[k]=f.data[k]}
  f.data=data;show(f);changed();status('Older copy restored.')})));
 box.append(btn('Close',()=>box.remove()));$('bar').after(box);
}
