/* Documents: page setup, links, footnotes, comments, contents, shapes, find, changes, mail merge, templates */
const PAPER={a4:{name:'A4',css:'A4',twips:[11906,16838]},letter:{name:'Letter',css:'letter',twips:[12240,15840]},legal:{name:'Legal',css:'legal',twips:[12240,20160]}};
const MARGIN={normal:{name:'Normal margins',css:'20mm',twips:1134},narrow:{name:'Narrow margins',css:'12mm',twips:680},wide:{name:'Wide margins',css:'35mm',twips:1984}};
/* a shared file is someone else's data, so every setting is checked before use */
function setup(){const s=cur.data.setup||{};return{paper:PAPER.hasOwnProperty(s.paper)?s.paper:'a4',margin:MARGIN.hasOwnProperty(s.margin)?s.margin:'normal',
 spacing:[1,1.15,1.5,2].includes(+s.spacing)?+s.spacing:1,columns:[1,2,3].includes(+s.columns)?+s.columns:1,header:String(s.header||'').slice(0,100),footer:String(s.footer||'').slice(0,100)}}
function layout(node){const s=setup();node.style.lineHeight=s.spacing===1?'':String(s.spacing*1.3);node.style.columnCount=s.columns===1?'':s.columns}
const panel=(name,...kids)=>{const p=$('panel');if(p.dataset.open===name&&!kids.length){p.textContent='';p.dataset.open='';return}p.dataset.open=name;p.replaceChildren(...kids)};
const closePanel=()=>{$('panel').textContent='';$('panel').dataset.open=''};
const select=(value,options,fn)=>{const s=el('select');for(const [v,t] of options)s.append(el('option',{value:v,textContent:t}));s.value=value;s.onchange=()=>fn(s.value);return s};
const field=(placeholder,value='')=>el('input',{placeholder,value,ariaLabel:placeholder});
function pageSetup(){
 if($('panel').dataset.open==='setup')return closePanel();
 const s=setup(),set=(k,v)=>{cur.data.setup={...setup(),[k]:v};layout($('page'));changed()};
 const head=field('Header (top of each page)',s.header),foot=field('Footer (bottom of each page)',s.footer);head.maxLength=foot.maxLength=100;head.oninput=()=>set('header',head.value);foot.oninput=()=>set('footer',foot.value);
 panel('setup',select(s.paper,Object.entries(PAPER).map(([k,v])=>[k,v.name]),v=>set('paper',v)),select(s.margin,Object.entries(MARGIN).map(([k,v])=>[k,v.name]),v=>set('margin',v)),
  select(s.spacing,[[1,'Single spacing'],[1.15,'1.15 spacing'],[1.5,'1.5 spacing'],[2,'Double spacing']],v=>set('spacing',+v)),select(s.columns,[[1,'1 column'],[2,'2 columns'],[3,'3 columns']],v=>set('columns',+v)),head,foot,btn('Done',closePanel));
}
/* everything typed by the person is inserted as text, never as page code */
const asHtml=node=>{const box=el('div');box.append(node);return box.innerHTML};
const selectedText=()=>{focusPage();return String(getSelection())};
function addLink(){
 const chosen=selectedText();let url=(prompt('Web address, email or phone number')||'').trim();if(!url)return;
 if(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url))url='mailto:'+url;else if(/^\+?[\d ]{7,}$/.test(url))url='tel:'+url.replace(/ /g,'');else if(!/^(https?|mailto|tel):/i.test(url))url='https://'+url;
 if(!/^(https?:|mailto:|tel:)/i.test(url))return;
 exec('insertHTML',asHtml(el('a',{href:url,textContent:chosen||url.replace(/^(mailto|tel):/,'')})));
}
function addFootnote(){
 const text=(prompt('Footnote text')||'').trim();if(!text)return;focusPage();const s=getSelection();s.collapseToEnd();
 const mark=el('sup',{textContent:'*'});mark.setAttribute('data-fn',text);const r=s.getRangeAt(0);r.insertNode(mark);r.setStartAfter(mark);r.collapse(true);s.removeAllRanges();s.addRange(r);notes();changed();
}
function addComment(){
 const chosen=selectedText();if(!chosen.trim()){status('Select some words first, then add the comment.');return}
 const text=(prompt('Comment')||'').trim();if(!text)return;focusPage();
 const id='c'+newId(),span=el('span',{textContent:chosen});span.setAttribute('data-c',id);(cur.data.comments||=[]).push({id,text});exec('insertHTML',asHtml(span));notes();
}
/* footnotes are numbered in order; footnotes and comments are listed under the page */
function notes(){
 const box=$('notes');box.textContent='';
 $('page').querySelectorAll('[data-fn]').forEach((mark,i)=>{mark.contentEditable='false';if(mark.textContent!==String(i+1))mark.textContent=i+1;
  box.append(el('div',{className:'note'},el('span',{textContent:(i+1)+'. '+mark.getAttribute('data-fn')}),btn('Edit',()=>{const t=prompt('Footnote text',mark.getAttribute('data-fn'));if(t?.trim()){mark.setAttribute('data-fn',t.trim());notes();changed()}}),btn('Remove',()=>{mark.remove();notes();changed()})))});
 for(const c of cur.data.comments||[]){const span=$('page').querySelector(`[data-c="${CSS.escape(String(c.id))}"]`);if(!span)continue;
  box.append(el('div',{className:'note'},el('span',{textContent:'💬 “'+span.textContent.slice(0,40)+'”: '+c.text}),btn('Resolve',()=>{span.replaceWith(...span.childNodes);cur.data.comments=cur.data.comments.filter(x=>x!==c);notes();changed()})))}
}
function contents(){
 const heads=[...$('page').querySelectorAll('h1,h2,h3')].filter(h=>h.textContent.trim()&&!h.closest('[data-toc]'));
 if(!heads.length){status('Give some lines a Heading style first.');return}
 const box=el('div');box.setAttribute('data-toc','');box.append(el('p',{},el('b',{textContent:'Contents'})));
 for(const h of heads){const p=el('p',{textContent:h.textContent});p.style.marginLeft=(+h.nodeName[1]-1)*20+'px';box.append(p)}
 const old=$('page').querySelector('[data-toc]');if(old)old.replaceWith(box);else $('page').prepend(box);changed();status(old?'Contents updated.':'Contents added at the top.');
}
const pageBreak=()=>exec('insertHTML','<div data-break=""><br></div><p><br></p>');
/* shapes are drawn as pictures, so they stay the same in Word and PDF */
function drawShape(kind,fill,text){
 const c=el('canvas',{width:600,height:kind==='line'?60:kind==='arrow'?200:340}),g=c.getContext('2d'),w=c.width,h=c.height;g.fillStyle=g.strokeStyle=fill;g.lineWidth=10;g.beginPath();
 if(kind==='box')g.rect(8,8,w-16,h-16);else if(kind==='round')g.roundRect(8,8,w-16,h-16,48);else if(kind==='circle')g.ellipse(w/2,h/2,w/2-8,h/2-8,0,0,7);
 else if(kind==='triangle'){g.moveTo(w/2,8);g.lineTo(w-8,h-8);g.lineTo(8,h-8);g.closePath()}
 else if(kind==='arrow'){g.moveTo(8,70);g.lineTo(400,70);g.lineTo(400,10);g.lineTo(590,100);g.lineTo(400,190);g.lineTo(400,130);g.lineTo(8,130);g.closePath()}
 if(kind==='line'){g.moveTo(8,30);g.lineTo(w-8,30);g.stroke()}else g.fill();
 if(text&&kind!=='line'){g.fillStyle='#fff';g.textAlign='center';g.textBaseline='middle';let size=48;do g.font=`bold ${size--}px sans-serif`;while(size>12&&g.measureText(text).width>w*0.7);g.fillText(text,w/2,kind==='triangle'?h*0.66:h/2,w*0.8)}
 return c.toDataURL('image/png');
}
function shapes(){
 const kind=select('box',[['box','Rectangle'],['round','Rounded box'],['circle','Oval'],['triangle','Triangle'],['arrow','Arrow'],['line','Line']],()=>{}),fill=el('input',{type:'color',value:'#3730a3',ariaLabel:'Shape colour'}),words=field('Words inside (optional)');
 panel('shape',kind,fill,words,btn('Add shape',()=>{exec('insertHTML',asHtml(el('img',{src:drawShape(kind.value,fill.value,words.value.trim()),width:kind.value==='line'?600:240,alt:words.value.trim()||kind.value})));closePanel()}),btn('Cancel',closePanel));
}
const textNodes=root=>{const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),list=[];for(let n;(n=w.nextNode());)if(!n.parentNode.closest('[data-fn]'))list.push(n);return list};
function findReplace(){
 if($('panel').dataset.open==='find')return closePanel();
 const what=field('Find'),into=field('Replace with'),said=el('small');let at=null;
 const matches=()=>{const q=what.value.toLowerCase(),list=[];if(q)for(const n of textNodes($('page'))){const t=n.data.toLowerCase();for(let i=t.indexOf(q);i>=0;i=t.indexOf(q,i+q.length))list.push([n,i])}return list};
 const go=i=>{const m=matches();if(!m.length){said.textContent='Not found';at=null;return}at=i%m.length;const[n,start]=m[at],r=document.createRange();r.setStart(n,start);r.setEnd(n,start+what.value.length);const s=getSelection();s.removeAllRanges();s.addRange(r);n.parentNode.scrollIntoView({block:'center'});said.textContent=(at+1)+' of '+m.length};
 what.oninput=()=>{at=null;said.textContent=what.value?matches().length+' found':''};
 panel('find',what,into,btn('Next',()=>go(at===null?0:at+1)),
  btn('Replace',()=>{const m=matches();if(at===null||!m[at])return go(0);const[n,start]=m[at];n.replaceData(start,what.value.length,into.value);changed();at=null;go(0)}),
  btn('Replace all',()=>{const m=matches();for(const[n,start] of m.reverse())n.replaceData(start,what.value.length,into.value);if(m.length)changed();said.textContent=m.length+' replaced';at=null}),btn('Close',closePanel),said);
}
/* changes: compares the words now with a copy kept when tracking was switched on */
const plain=html=>{const box=new DOMParser().parseFromString(clean(html),'text/html').body;for(const n of box.querySelectorAll('p,div,h1,h2,h3,li,tr,br'))n.after('\n');for(const n of box.querySelectorAll('[data-fn]'))n.remove();return box.textContent.replace(/\n{2,}/g,'\n').trim()};
function difference(before,after){
 const a=before.match(/\s+|[^\s]+/g)||[],b=after.match(/\s+|[^\s]+/g)||[];let s=0,e=0;
 while(s<a.length&&s<b.length&&a[s]===b[s])s++;while(e<a.length-s&&e<b.length-s&&a[a.length-1-e]===b[b.length-1-e])e++;
 const x=a.slice(s,a.length-e),y=b.slice(s,b.length-e),out=[['',a.slice(0,s).join('')]];
 if(x.length*y.length>4e6)out.push(['del',x.join('')],['ins',y.join('')]);
 else{const L=Array.from({length:x.length+1},()=>new Uint32Array(y.length+1));
  for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)L[i][j]=x[i]===y[j]?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);
  for(let i=0,j=0;i<x.length||j<y.length;){if(i<x.length&&j<y.length&&x[i]===y[j]){out.push(['',x[i]]);i++;j++}else if(j>=y.length||(i<x.length&&L[i+1][j]>=L[i][j+1]))out.push(['del',x[i++]]);else out.push(['ins',y[j++]])}}
 out.push(['',a.slice(a.length-e).join('')]);return out;
}
function changes(){
 if($('panel').dataset.open==='changes')return closePanel();
 if(typeof cur.data.baseline!=='string')return panel('changes',el('span',{textContent:'Track changes keeps a copy of the text as it is now, then shows what was added and removed.'}),btn('Start tracking',()=>{cur.data.baseline=clean($('page').innerHTML);changed();closePanel();status('Tracking changes from now.')}),btn('Cancel',closePanel));
 const view=el('div',{className:'diff'}),parts=difference(plain(cur.data.baseline),plain($('page').innerHTML));
 for(const[kind,text] of parts)view.append(kind?el(kind,{textContent:text}):text);
 panel('changes',view,btn('Keep all changes',()=>{delete cur.data.baseline;changed();closePanel()}),
  btn('Undo all changes',()=>{if(!confirm('Go back to the text as it was when tracking started?'))return;$('page').innerHTML=clean(cur.data.baseline);delete cur.data.baseline;notes();changed();closePanel()}),btn('Close',closePanel));
}
/* mail merge: {{Name}} in the letter is filled from the column headed Name, one page for each row */
function mailMerge(){
 if($('panel').dataset.open==='merge')return closePanel();
 const sheets=files.filter(f=>f.type==='sheet'&&visible(f));
 if(!sheets.length)return panel('merge',el('span',{textContent:'First make a spreadsheet with headings such as Name in row 1, or open a CSV or Excel file.'}),btn('Close',closePanel));
 const which=select(sheets[0].id,sheets.map(f=>[f.id,f.title||'Untitled spreadsheet']),()=>{});
 panel('merge',el('span',{textContent:'Type {{Name}} in your letter where a column value should go. Then choose the list:'}),which,btn('Make letters',()=>{
  const list=upgrade(structuredClone(sheets.find(f=>f.id===which.value).data)).sheets[0],[R,C]=used(list),done=new Map();
  const heads=[...Array(C)].map((_,c)=>shown(letter(c)+1,list,done).trim().toLowerCase()),rows=[];
  for(let r=2;r<=Math.min(R,201);r++){const row=[...Array(C)].map((_,c)=>pretty(letter(c)+r,list,done));if(row.some(v=>v!==''))rows.push(row)}
  if(!rows.length){alert('That list has no rows under the headings.');return}
  const template=clean($('page').innerHTML),unknown=new Set(),letters=el('div');
  rows.forEach((row,i)=>{const one=new DOMParser().parseFromString(template,'text/html').body;
   for(const n of textNodes(one))n.data=n.data.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(m,key)=>{const c=heads.indexOf(key.toLowerCase());if(c<0){unknown.add(m);return m}return row[c]});
   if(i){const gap=el('div',{innerHTML:'<br>'});gap.setAttribute('data-break','');letters.append(gap)}letters.append(...one.childNodes)});
  const title=(cur.title||$('title').value||'Letter')+' (merged)',data={html:letters.innerHTML,setup:setup(),pageNumbers:cur.data.pageNumbers};
  save();create('doc',data,title);alert(rows.length+' letters made.'+(unknown.size?' No column found for '+[...unknown].join(', ')+'.':''))}),btn('Close',closePanel));
}
function docExtras(){
 closePanel();layout($('page'));notes();
 $('tools').prepend(pick('Insert…',[['link','Link'],['shape','Shape'],['footnote','Footnote'],['comment','Comment'],['break','Page break'],['toc','Table of contents']],v=>({link:addLink,shape:shapes,footnote:addFootnote,comment:addComment,break:pageBreak,toc:contents})[v]()),
  btn('Page setup',pageSetup),btn('Find & replace',findReplace),btn('Track changes',changes),btn('Mail merge',mailMerge));
}
function printDoc(a){
 const s=setup(),body=el('div',{innerHTML:clean($('page').innerHTML)});layout(body);body.querySelectorAll('[data-c]').forEach(n=>n.removeAttribute('data-c'));a.append(body);
 const foot=[...body.querySelectorAll('[data-fn]')];
 if(foot.length)a.append(el('div',{className:'pnotes'},...foot.map((n,i)=>el('p',{textContent:(i+1)+'. '+n.getAttribute('data-fn')}))));
 const str=t=>'"'+t.replace(/[\\"\n\r\f]/g,c=>'\\'+c.charCodeAt(0).toString(16)+' ')+'"';
 let rules=`size:${PAPER[s.paper].css};margin:${MARGIN[s.margin].css};`;
 if(s.header)rules+=`@top-center{content:${str(s.header)}}`;
 if(s.footer)rules+=`@bottom-left{content:${str(s.footer)}}`;
 if(cur.data.pageNumbers)rules+='@bottom-center{content:counter(page)}';
 document.head.append(el('style',{id:'pagecss',textContent:`@page{${rules}}`}));
}
const TEMPLATES={
 cv:['CV','<h1>Your Full Name</h1><p>Town, Nigeria · Phone · Email</p><h2>Profile</h2><p>Two or three lines about who you are and the work you want.</p><h2>Experience</h2><h3>Job title, Company (Year – Year)</h3><ul><li>What you did</li><li>What you achieved</li></ul><h2>Education</h2><p>Qualification, School (Year)</p><h2>Skills</h2><ul><li>Skill</li><li>Skill</li></ul><h2>References</h2><p>Available on request.</p>'],
 letter:['Letter','<p style="text-align: right;">Your Name<br>Your Address<br>Date</p><p>Recipient Name<br>Recipient Address</p><p>Dear {{Name}},</p><h3>SUBJECT OF THE LETTER</h3><p>Say why you are writing.</p><p>Give the details and what you would like to happen next.</p><p>Yours faithfully,</p><p><br></p><p>Your Name</p>'],
 invoice:['Invoice','<h1>INVOICE</h1><p><b>Your Business Name</b><br>Address · Phone · Email</p><p>Invoice number: 001<br>Date: </p><p><b>Bill to:</b> Customer name</p><table><tbody><tr><td><b>Item</b></td><td><b>Quantity</b></td><td><b>Price (₦)</b></td><td><b>Amount (₦)</b></td></tr><tr><td><br></td><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td><td><br></td></tr><tr><td><b>Total</b></td><td><br></td><td><br></td><td><br></td></tr></tbody></table><p>Payment details: Bank · Account name · Account number</p><p>Thank you for your business.</p>']
};
$('template').onchange=()=>{const t=TEMPLATES[$('template').value];$('template').value='';if(t)create('doc',{html:t[1]},t[0])};
$('page').addEventListener('input',()=>{if($('notes').childElementCount||$('page').querySelector('[data-fn]'))notes()});
