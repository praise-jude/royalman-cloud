$('picture').onchange=async()=>{const file=$('picture').files[0];if(!file||!pictureDone)return;try{await pictureDone(file)}catch(e){console.error(e);alert('Could not add that picture.')}};
$('import').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file)return;
 const name=file.name.replace(/\.[^.]+$/,''),ext=file.name.split('.').pop().toLowerCase();
 try{
  if(file.size>15e6)throw new Error('big');
  const buf=await file.arrayBuffer();let got;
  if(ext==='docx'){
   const r=await mammoth.convertToHtml({arrayBuffer:buf}),box=new DOMParser().parseFromString(clean(r.value),'text/html');
   for(const img of box.querySelectorAll('img')){const p=await shrink(await(await dataBlob(img.src)));img.src=p.src;img.setAttribute('width',Math.min(p.w,620))}
   create('doc',{html:box.body.innerHTML||'<p><br></p>'},name);return}
  if(ext==='xlsx'){got=await readXlsx(buf);create('sheet',got.data,name)}
  else if(ext==='csv'){got=readCsv(new TextDecoder().decode(buf));create('sheet',got.data,name)}
  else if(ext==='pptx'){got=await readPptx(buf);create('slides',got.data,name)}
  else throw new Error('type');
  if(got.cut)alert('Some content could not be opened here. Your original file is unchanged.');
 }catch(err){console.error(err);alert(err.message==='big'?'That file is too large (over 15 MB).':err.message==='type'?'Choose a .docx, .xlsx, .csv or .pptx file.':'Could not open that file.')}
};
/* reads a data: picture without a network request, which the site's security rules do not allow */
function dataBlob(src){const[head,body]=src.split(','),bytes=Uint8Array.from(atob(body),c=>c.charCodeAt(0));return new Blob([bytes],{type:head.slice(5).split(';')[0]})}
for(const b of document.querySelectorAll('[data-new]'))b.onclick=()=>create(b.dataset.new);
$('back').onclick=()=>{if(!save())return;cur=null;$('editor').hidden=true;$('pdftools').hidden=true;$('back').hidden=true;$('home').hidden=false;renderList();refreshOnline()};
$('search').oninput=renderList;$('title').oninput=changed;$('page').oninput=changed;
$('page').addEventListener('click',e=>{if(e.target.nodeName==='IMG')selectPicture(e.target);else if(pic)selectPicture(null)});
document.addEventListener('visibilitychange',()=>{if(document.hidden)save()});
addEventListener('pagehide',save);
$('page').addEventListener('paste',e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))});
renderList();
renderList();
syncAll().then(openShared);
if('serviceWorker' in navigator&&!window.Android)navigator.serviceWorker.register('/office-sw.js',{scope:'/office'}).catch(e=>console.warn(e));
