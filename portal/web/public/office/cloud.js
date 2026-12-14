/* Saving to a Royalman Cloud account and view-only links. Without an account nothing leaves the browser. */
let me=null,online=[],uploading=null,again=false;
async function call(method,path,body){
 const r=await fetch(path,{method,credentials:'same-origin',headers:body?{'content-type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
 const data=await r.json().catch(()=>null);
 if(!r.ok||!data)throw Object.assign(new Error(data?.error||'Could not reach your account.'),{status:r.status});
 return data;
}
/* a file that belongs to another account stays hidden on a shared phone */
const visible=f=>!f.owner||f.owner===me?.id;
const mine=f=>me&&f.owner===me.id;
async function upload(f){
 const sent=f.updated,got=await call('PUT','/api/account/office/'+f.id,{type:f.type,title:f.title.slice(0,120),data:f.data,version:f.owner===me.id?f.version||0:0});
 f.owner=me.id;f.version=got.version;if(f.updated===sent)f.synced=sent;persist();
}
/* one upload at a time; if both copies changed, this one is kept as a new file */
async function sync(){
 if(cur&&isLive(cur))return liveSync();if(!cur||!mine(cur))return;if(uploading){again=true;return}
 const f=cur;uploading=f;
 try{if(f.synced!==f.updated){await upload(f);if(cur===f)status('Saved to your account')}}
 catch(e){
  if(e.status===409){Object.assign(f,{id:newId(),version:0,title:((f.title||'Untitled')+' (this device)').slice(0,120),updated:Date.now()});delete f.synced;persist();if(cur===f){$('title').value=f.title;status('Both copies were changed, so this one is now a separate file.')}again=true}
  else if(cur===f)status('Saved on this device only: '+e.message)
 }
 uploading=null;if(again){again=false;sync()}
}
const ME='royal-office-me';
const remembered=()=>{try{return JSON.parse(localStorage.getItem(ME))}catch{return null}};
me=remembered();
async function refreshOnline(){
 try{const r=await call('GET','/api/account/office');me=r.customer;online=r.files;localStorage.setItem(ME,JSON.stringify(me));markLive()}
 catch(e){online=[];if(e.status===401){me=null;localStorage.removeItem(ME)}else me=remembered()}
 account();if(!cur)renderList();
}
/* changes made without internet go up when it returns */
async function syncAll(){
 await refreshOnline();
 for(const f of files.filter(f=>mine(f)&&!isLive(f)&&f.synced!==f.updated&&f!==cur)){try{await upload(f)}catch(e){console.warn(e.message)}}
 for(const f of files.filter(f=>isLive(f)&&f.synced!==f.updated&&f!==cur))await liveSync(f);
 sync();refreshOnline();
}
addEventListener('online',syncAll);
function account(){
 const box=$('account');box.textContent='';
 if(me)box.append('Signed in as '+me.name+'. Tap “Save online” on a file to keep it in your account.');
 else if(location.protocol==='https:'&&!window.Android||location.hostname==='localhost')box.append(el('a',{href:'/login?next=%2Foffice',textContent:'Sign in'}),' to save files to your account and share them.');
}
async function openOnline(entry){
 try{const got=await call('GET','/api/account/office/'+entry.id);
  const f={id:got.id,type:got.type,title:got.title,data:got.data,version:got.version,owner:me.id,updated:Date.now()};f.synced=f.updated;if(entry.live){f.live=true;f.base=snapshot(f)}
  const local=files.find(x=>x.id===f.id&&mine(x));
  if(local&&local.synced!==local.updated){Object.assign(local,{id:newId(),version:0,title:((local.title||'Untitled')+' (this device)').slice(0,120)});delete local.synced}
  files=files.filter(x=>!(x.id===f.id&&x.owner===me.id));files.push(f);persist();show(f)}
 catch(e){alert(e.message)}
}
/* the buttons under each file on the first screen */
function cloudButtons(f){
 if(!me||f.together)return[];
 if(!mine(f))return[btn('Save online',async e=>{e.target.disabled=true;try{await upload(f)}catch(err){alert(err.message)}refreshOnline()})];
 return[btn('Share',()=>share(f))];
}
async function share(f){
 try{if(f.synced!==f.updated)await upload(f);
  const known=online.find(x=>x.id===f.id)?.shared;
  if(known&&confirm('This file has a view link. OK stops sharing it. Cancel shows the link.')){await call('POST',`/api/account/office/${f.id}/share`,{on:false});alert('Sharing stopped.');return refreshOnline()}
  const{token}=await call('POST',`/api/account/office/${f.id}/share`,{on:true}),link=location.origin+'/office?s='+token;
  prompt('Anyone with this link can view and copy this file. Copy it:',link);refreshOnline()}
 catch(e){alert(e.message)}
}
/* files saved online from another device, or changed there */
function onlineRows(list,q){
 for(const entry of online){
  const local=files.find(f=>f.id===entry.id&&mine(f));
  if(local&&(local.version>=entry.version))continue;
  if(!inView(entry.folder,entry.trash))continue;
  if(q&&!entry.title.toLowerCase().includes(q))continue;
  list.append(el('div',{className:'doc'},el('button',{className:'open',textContent:(entry.title||'Untitled')+(local?' — newer copy online':''),onclick:()=>openOnline(entry)},el('small',{textContent:TYPES[entry.type].name+' · in your account'}))));
 }
}
async function openShared(){
 const query=new URLSearchParams(location.search),together=query.get('e');if(together){history.replaceState(null,'','/office');return joinTogether(together)}
 const token=query.get('s');if(!token)return;
 history.replaceState(null,'','/office');
 try{const got=await call('GET','/api/public/office/'+encodeURIComponent(token));
  if(!TYPES[got.type])return;
  create(got.type,got.data,(got.title+' (shared copy)').slice(0,120));status('This is your own copy of a shared file.')}
 catch(e){alert(e.message)}
}
