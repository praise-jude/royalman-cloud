/* Documents */
let range=null,pic=null;
const inPage=n=>n&&$('page').contains(n);
document.addEventListener('selectionchange',()=>{const s=getSelection();if(s.rangeCount&&inPage(s.anchorNode))range=s.getRangeAt(0).cloneRange()});
/* a tap on a list or colour box moves the cursor away, so put it back first */
function focusPage(){const s=getSelection(),kept=s.rangeCount&&inPage(s.anchorNode)?s.getRangeAt(0).cloneRange():range;$('page').focus();if(kept&&inPage(kept.startContainer)){s.removeAllRanges();s.addRange(kept)}}
function exec(command,value){focusPage();document.execCommand(command,false,value);changed()}
const here=tag=>{const s=getSelection();let n=s.rangeCount&&inPage(s.anchorNode)?s.anchorNode:range?.startContainer;while(inPage(n)&&n!==$('page')){if(n.nodeName===tag)return n;n=n.parentNode}return null};
function insertTable(size){const [r,c]=size.split('x').map(Number);exec('insertHTML','<table><tbody>'+('<tr>'+'<td><br></td>'.repeat(c)+'</tr>').repeat(r)+'</tbody></table><p><br></p>')}
function tableEdit(what){
 const cell=here('TD')||here('TH');if(!cell){status('Tap inside a table first.');return}
 const row=cell.parentNode,table=cell.closest('table'),at=cell.cellIndex;
 if(what==='row'){const n=row.cloneNode(true);for(const td of n.cells)td.innerHTML='<br>';row.after(n)}
 if(what==='col')for(const tr of table.rows)(tr.cells[at]||tr.cells[tr.cells.length-1]).after(el('td',{innerHTML:'<br>'}));
 if(what==='delrow')row.remove();
 if(what==='delcol')for(const tr of [...table.rows])tr.cells[at]?.remove();
 if(what==='del'||!table.rows.length||!table.rows[0].cells.length)table.remove();
 changed();
}
function selectPicture(img){pic?.classList.remove('sel');pic=img;img?.classList.add('sel');
 $('tools').textContent='';if(!img)return docTools();
 $('tools').append(...[['Small',200],['Medium',360],['Full width',640]].map(([t,w])=>btn(t,()=>{img.setAttribute('width',w);changed()})),
  btn('Delete picture',()=>{img.remove();selectPicture(null);changed()}),btn('Done',()=>selectPicture(null)))}
function docTools(){
 const f=cur,t=$('tools');t.textContent='';
 t.append(btn('Picture',()=>choosePicture(async file=>{const p=await shrink(file);exec('insertHTML',`<img src="${p.src}" width="${Math.min(360,p.w)}" alt=""><br>`)})),
  pick('Insert table',[['2x2','2 × 2'],['3x3','3 × 3'],['4x4','4 × 4'],['6x3','6 rows × 3']],insertTable),
  pick('Edit table',[['row','Add row'],['col','Add column'],['delrow','Delete row'],['delcol','Delete column'],['del','Delete table']],tableEdit),
  pick('Font',['Arial','Times New Roman','Georgia','Verdana','Courier New'].map(x=>[x,x]),v=>exec('fontName',v)),
  pick('Text size',[['2','Small'],['3','Normal'],['4','Large'],['5','Larger'],['6','Very large'],['7','Huge']],v=>exec('fontSize',v)),
  colour('Text','#c00000',v=>exec('foreColor',v)),colour('Highlight','#ffff00',v=>exec('hiliteColor',v)));
 const n=btn('Page numbers',()=>{f.data.pageNumbers=!f.data.pageNumbers;n.classList.toggle('on',f.data.pageNumbers);changed()});n.classList.toggle('on',!!f.data.pageNumbers);t.append(n);
}
/* Word export: the page is read element by element, carrying the formatting down */
const esc=s=>s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]));
const hex=c=>{if(!c)return null;if(/^#[0-9a-f]{6}$/i.test(c))return c.slice(1);const m=c.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);if(!m||m[4]==='0')return null;return m.slice(1,4).map(x=>(+x).toString(16).padStart(2,'0')).join('')};
const SIZE={1:16,2:20,3:24,4:28,5:36,6:48,7:72};
function marks(n,f){
 const g={...f},t=n.nodeName,s=n.style;
 if(t==='B'||t==='STRONG'||s.fontWeight==='bold'||+s.fontWeight>=600)g.b=1;
 if(t==='I'||t==='EM'||s.fontStyle==='italic')g.i=1;
 if(t==='U'||s.textDecorationLine.includes('underline'))g.u=1;
 if(t==='S'||t==='STRIKE'||s.textDecorationLine.includes('line-through'))g.s=1;
 if(t==='FONT'){if(n.getAttribute('color'))g.color=hex(n.getAttribute('color'))||g.color;if(n.getAttribute('face'))g.font=n.getAttribute('face');if(SIZE[n.getAttribute('size')])g.size=SIZE[n.getAttribute('size')]}
 if(s.color)g.color=hex(s.color)||g.color;
 if(s.backgroundColor)g.fill=hex(s.backgroundColor)||g.fill;
 if(s.fontFamily)g.font=s.fontFamily.split(',')[0].replace(/["']/g,'');
 return g;
}
function wordXml(root,x){
 const pictures=x.pictures;
 const BLOCK=/^(P|DIV|H1|H2|H3|LI)$/;
 function body(node){
  const out=[];let runs='',ps={};
  const flush=force=>{if(runs||force){const p=(ps.head?`<w:pStyle w:val="Heading${ps.head}"/>`:'')+(x.spacing!==1?`<w:spacing w:line="${Math.round(240*x.spacing)}" w:lineRule="auto"/>`:'')+(ps.list?'<w:ind w:left="720" w:hanging="360"/>':'')+(ps.align?`<w:jc w:val="${ps.align}"/>`:'');out.push('<w:p>'+(p?`<w:pPr>${p}</w:pPr>`:'')+runs+'</w:p>')}runs=''};
  const run=(text,f)=>{const r=(f.font?`<w:rFonts w:ascii="${esc(f.font)}" w:hAnsi="${esc(f.font)}"/>`:'')+(f.b?'<w:b/>':'')+(f.i?'<w:i/>':'')+(f.s?'<w:strike/>':'')+(f.color?`<w:color w:val="${f.color}"/>`:'')+(f.size?`<w:sz w:val="${f.size}"/>`:'')+(f.u?'<w:u w:val="single"/>':'')+(f.fill?`<w:shd w:val="clear" w:fill="${f.fill}"/>`:'');runs+=`<w:r>${r?`<w:rPr>${r}</w:rPr>`:''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`};
  const picture=img=>{const m=img.src.match(/^data:image\/(png|jpe?g|gif);base64,(.+)$/i);if(!m)return;
   const n=pictures.length+1,ext=m[1].toLowerCase().replace('jpg','jpeg');pictures.push({n,ext,data:m[2]});
   const wide=Math.min(+img.getAttribute('width')||img.naturalWidth||360,620),cx=Math.round(wide*9525),cy=Math.round(cx*(img.naturalHeight||1)/(img.naturalWidth||1));
   runs+=`<w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="Picture ${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="img${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`};
  function walk(n,f){
   if(n.nodeType===3){if(n.data.trim()===''&&/\n/.test(n.data))return;run(n.data,f);return}
   if(n.nodeType!==1)return;const t=n.nodeName;
   if(t==='TABLE'){flush();const borders=['top','left','bottom','right','insideH','insideV'].map(s=>`<w:${s} w:val="single" w:sz="4"/>`).join('');
    out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>`+[...n.rows].map(r=>'<w:tr>'+[...r.cells].map(c=>`<w:tc>${body(c)||'<w:p/>'}</w:tc>`).join('')+'</w:tr>').join('')+'</w:tbl>');return}
   if(t==='BR'){if(n.nextSibling)runs+='<w:r><w:br/></w:r>';return}
   if(t==='IMG'){picture(n);return}
   if(n.hasAttribute('data-break')){flush();out.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');return}
   if(n.hasAttribute('data-fn')){x.notes.push(n.getAttribute('data-fn'));runs+=`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${x.notes.length}"/></w:r>`;return}
   const g=marks(n,f),block=BLOCK.test(t),old=ps;
   if(t==='A'&&n.getAttribute('href')){x.links.push(n.getAttribute('href'));runs+=`<w:hyperlink r:id="link${x.links.length}">`;n.childNodes.forEach(c=>walk(c,{...g,color:'0563C1',u:1}));runs+='</w:hyperlink>';return}
   const note=x.comments.find(c=>c.id===n.getAttribute('data-c'));
   if(note){const k=x.used.push(note)-1;runs+=`<w:commentRangeStart w:id="${k}"/>`;n.childNodes.forEach(c=>walk(c,g));runs+=`<w:commentRangeEnd w:id="${k}"/><w:r><w:commentReference w:id="${k}"/></w:r>`;return}
   if(block){flush();ps={...ps};if(t[0]==='H')ps.head=t[1];const align=n.style.textAlign||n.getAttribute('align');if(align)ps.align=align==='justify'?'both':align}
   if(t==='LI'){ps.list=true;const list=n.parentNode;run((list.nodeName==='OL'?([...list.children].indexOf(n)+1)+'. ':'• '),{})}
   n.childNodes.forEach(c=>walk(c,g));
   if(block){flush(!n.querySelector('p,div,table,ul,ol'));ps=old}
  }
  node.childNodes.forEach(c=>walk(c,{}));flush();
  return out.join('');
 }
 return body(root);
}
async function makeDocx(){
 const zip=new JSZip(),set=setup(),numbered=!!cur.data.pageNumbers;
 const x={pictures:[],links:[],notes:[],used:[],comments:cur.data.comments||[],spacing:set.spacing};
 const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships',W='http://schemas.openxmlformats.org/wordprocessingml/2006/main',T='application/vnd.openxmlformats-officedocument.wordprocessingml.';
 const text=wordXml($('page'),x);
 const part=(tag,inner,more='')=>`<?xml version="1.0"?><w:${tag} xmlns:w="${W}"${more}>${inner}</w:${tag}>`;
 const para=(t,extra='')=>`<w:p>${extra}<w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
 const centre='<w:pPr><w:jc w:val="center"/></w:pPr>';
 const head=(n,size)=>`<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:pPr><w:outlineLvl w:val="${n-1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
 const parts=[['styles','styles',part('styles',head(1,36)+head(2,30)+head(3,26))],
  ['header','header',part('hdr',set.header?para(set.header,centre):'<w:p/>')],
  ['footer','footer',part('ftr',(set.footer?para(set.footer,centre):'')+(numbered?`<w:p>${centre}<w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>`:'')||'<w:p/>')],
  ['footnotes','footnotes',part('footnotes','<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'+x.notes.map((n,i)=>`<w:footnote w:id="${i+1}"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> ${esc(n)}</w:t></w:r></w:p></w:footnote>`).join(''))],
  ['comments','comments',part('comments',x.used.map((c,i)=>`<w:comment w:id="${i}" w:author="Royal Office">${para(c.text)}</w:comment>`).join(''))]];
 zip.file('[Content_Types].xml',`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="${T}document.main+xml"/>${parts.map(([n])=>`<Override PartName="/word/${n}.xml" ContentType="${T}${n}+xml"/>`).join('')}</Types>`);
 zip.file('_rels/.rels',`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`);
 zip.file('word/_rels/document.xml.rels',`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.map(([n,type])=>`<Relationship Id="${n}" Type="${R}/${type}" Target="${n}.xml"/>`).join('')}${x.pictures.map(p=>`<Relationship Id="img${p.n}" Type="${R}/image" Target="media/image${p.n}.${p.ext}"/>`).join('')}${x.links.map((l,i)=>`<Relationship Id="link${i+1}" Type="${R}/hyperlink" Target="${esc(l)}" TargetMode="External"/>`).join('')}</Relationships>`);
 for(const p of x.pictures)zip.file(`word/media/image${p.n}.${p.ext}`,p.data,{base64:true});
 for(const [n,,xml] of parts)zip.file(`word/${n}.xml`,xml);
 const [w,h]=PAPER[set.paper].twips,m=MARGIN[set.margin].twips;
 zip.file('word/document.xml',`<?xml version="1.0"?><w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${text}<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="${w}" w:h="${h}"/><w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="567" w:footer="567"/><w:cols w:num="${set.columns}" w:space="567"/></w:sectPr></w:body></w:document>`);
 return zip.generateAsync({type:'blob'});
}
TYPES.doc={
 name:'Document',
 blank:()=>({html:'<p><br></p>'}),
 info(){const w=($('page').innerText.trim().match(/\S+/g)||[]).length;return w+(w===1?' word · ':' words · ')},
 collect(){cur.data.html=clean($('page').innerHTML)},
 open(){
  range=null;pic=null;$('page').innerHTML=clean(cur.data.html);const bar=$('bar');
  bar.append(btn('Word',()=>out('docx',makeDocx),'primary'),btn('PDF',pdf,'primary'),
   pick('Style',[['p','Normal'],['h1','Heading 1'],['h2','Heading 2'],['h3','Heading 3']],v=>exec('formatBlock',v)));
  for(const [c,t] of [['bold','Bold'],['italic','Italic'],['underline','Underline'],['strikeThrough','Strike'],['insertUnorderedList','• List'],['insertOrderedList','1. List'],['justifyLeft','Left'],['justifyCenter','Centre'],['justifyRight','Right'],['undo','Undo'],['redo','Redo']])bar.append(btn(t,()=>exec(c)));
  docTools();docExtras();
 },
 print(a){printDoc(a)}
};
