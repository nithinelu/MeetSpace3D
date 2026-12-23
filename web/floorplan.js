/* Floor plan import: open a PDF floor plan, find the meeting rooms, size them, pick a device for each and save one
   Video Room Calculator file per room plus a floor summary CSV (rooms, devices, coverage, combined BOQ).
   How rooms are found: the page is rendered (pdf.js, web/vendor/pdfjs) and every dark pixel counts as a wall. From each
   meeting-room label in the PDF's text (or a click on a scanned plan) the free space is flood-filled until the walls stop
   it. Door swings seal doorways; if the fill escapes through an open doorway the walls are thickened step by step.
   The scale comes from a measurement, room areas printed on the plan (e.g. "24.5 m²"), or a "1:100" note. */
const FP_KW_DEFAULT="meeting, conference, conf, board room, boardroom, huddle, training, seminar, vc, video, collab, collaboration, discussion, interview, focus, mr";
const FP_KW_OLD="meeting, conference, conf, board, boardroom, huddle, training, seminar, vc, video, collab, collaboration, discussion, interview, focus, mr";
const FP_MAXPX=4200;                       // longest side of the analysis render
const FP_INK={dark:120,normal:170,light:215}; // luminance below this counts as a line
const FP={pdf:null,file:"",page:1,pages:0,W:0,H:0,k:1,ink:null,dil:new Map(),stamp:null,gen:0,texts:[],lines:[],
  rooms:[],pg:{},mode:"",pts:[],drag:null,zoom:1,sel:null,busy:false,nextId:1};
function fpCfg(){
  S.fp=Object.assign({vendor:"Cisco",type:"bar",kw:FP_KW_DEFAULT,ceil:2.8,ink:"normal"},S.fp||{});
  if(S.fp.kw===FP_KW_OLD) S.fp.kw=FP_KW_DEFAULT; // the first default matched "Writable board" and other furniture notes
  return S.fp;
}
const fpR1=v=>Math.round(v*10)/10;
const fpMsg=t=>{$("fpMsg").textContent=t||"";};
const fpTick=()=>new Promise(r=>setTimeout(r,0));

/* ---------- pdf.js ---------- */
let fpLib=null;
async function fpPdfjs(){
  if(!fpLib) fpLib=import("./vendor/pdfjs/pdf.min.js").then(m=>{
    m.GlobalWorkerOptions.workerSrc=new URL("vendor/pdfjs/pdf.worker.min.js",document.baseURI).href; return m;});
  try{return await fpLib;}catch(e){fpLib=null; throw e;}
}
async function fpOpenFile(file){
  if(!file) return;
  FP.busy=true; fpMsg(`Opening ${file.name}…`);
  try{
    const lib=await fpPdfjs(), data=new Uint8Array(await file.arrayBuffer());
    if(FP.task) FP.task.destroy().catch(()=>{}); // free the previous PDF
    FP.task=lib.getDocument({data,isEvalSupported:false,wasmUrl:new URL("vendor/pdfjs/wasm/",document.baseURI).href});
    FP.pdf=await FP.task.promise;
    Object.assign(FP,{file:file.name.replace(/\.pdf$/i,""),pages:FP.pdf.numPages,rooms:[],pg:{},sel:null,nextId:1,zoom:1,key:null});
    const old=fpRecall();
    $("fpPage").innerHTML=Array.from({length:FP.pages},(_,i)=>`<option value="${i+1}">Page ${i+1} of ${FP.pages}</option>`).join("");
    $("fpPage").hidden=FP.pages<2;
    await fpShowPage(old?old.page:1,!old);
    FP.key=FP.pdf.fingerprints[0];
    if(old){fpRefresh(); fpMsg(`Page ${FP.page}: ${FP.rooms.length} room${FP.rooms.length===1?"":"s"} restored from last time, ${FP.rooms.filter(R=>R.done).length} marked done. Find rooms searches the plan again.`);}
    fpKeep();
  }catch(e){fpMsg("Couldn't open the PDF: "+(e.message||e));}
  finally{FP.busy=false;}
}

/* The rooms, sizes and Done marks of the last 10 plans are kept with the app's settings (by PDF fingerprint), so work on a
   floor can go on another day. They are left out of saved room projects. */
function fpKeep(){
  if(!FP.key) return;
  const c=fpCfg(), P=c.plans||(c.plans={});
  delete P[FP.key];
  if(FP.rooms.length) P[FP.key]={page:FP.page,pg:FP.pg,rooms:FP.rooms.map(({warn,...R})=>R)};
  Object.keys(P).slice(0,-10).forEach(k=>delete P[k]);
  save();
}
function fpRecall(){
  const o=(fpCfg().plans||{})[FP.pdf.fingerprints[0]];
  if(!o||!Array.isArray(o.rooms)||!o.rooms.length) return null;
  const c=JSON.parse(JSON.stringify(o));
  FP.rooms=c.rooms; FP.pg=c.pg||{}; FP.nextId=Math.max(...c.rooms.map(R=>R.id))+1;
  FP.rooms.forEach(R=>{if(!FP.pg[R.page]) FP.pg[R.page]={mpp:null,src:"",how:"auto"};});
  return {page:c.page>=1&&c.page<=FP.pages?c.page:1};
}

/* Render a page, read its text and build the line mask. detect=true also looks for meeting rooms. */
async function fpShowPage(n,detect){
  const lib=await fpPdfjs(), page=await FP.pdf.getPage(n);
  FP.page=n; $("fpPage").value=String(n); fpMsg(`Rendering page ${n}…`);
  const v1=page.getViewport({scale:1}), k=Math.min(8,FP_MAXPX/Math.max(v1.width,v1.height)), vp=page.getViewport({scale:k});
  const W=Math.floor(vp.width), H=Math.floor(vp.height), cv=$("fpCanvas");
  cv.width=W; cv.height=H;
  const ctx=cv.getContext("2d",{willReadFrequently:true});
  ctx.fillStyle="#fff"; ctx.fillRect(0,0,W,H);
  await page.render({canvas:cv,canvasContext:ctx,viewport:vp,background:"#ffffff"}).promise;
  Object.assign(FP,{W,H,k});
  // text items in page pixels
  const tc=await page.getTextContent(); FP.texts=[];
  for(const it of tc.items){
    const s=(it.str||"").trim(); if(!s) continue;
    const m=lib.Util.transform(vp.transform,it.transform), fh=Math.hypot(m[2],m[3]), sc=Math.hypot(m[0],m[1]);
    if(fh<3||!sc) continue; // invisible or hairline text
    const ux=m[0]/sc, uy=m[1]/sc, len=Math.max(it.width*k,fh*0.5*s.length*0.5), upx=uy, upy=-ux;
    const pts=[[m[4],m[5]],[m[4]+ux*len,m[5]+uy*len],[m[4]+upx*fh,m[5]+upy*fh],[m[4]+ux*len+upx*fh,m[5]+uy*len+upy*fh],
      [m[4]-upx*fh*0.25,m[5]-upy*fh*0.25],[m[4]+ux*len-upx*fh*0.25,m[5]+uy*len-upy*fh*0.25]];
    const xs=pts.map(p=>p[0]), ys=pts.map(p=>p[1]);
    FP.texts.push({s,fh,ux,uy,len,horiz:Math.abs(uy)<0.1&&ux>0,x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys)});
  }
  FP.lines=fpLines(FP.texts);
  fpBuildMask();
  if(!FP.pg[n]) FP.pg[n]={mpp:null,src:"",how:"auto"};
  $("fpEmpty").hidden=true; $("fpStage").hidden=false;
  fpZoom(1); fpDraw(); fpTable();
  if(detect) await fpDetect(); else fpScaleUi();
}
/* Join text pieces on the same line (PDFs often split "MEETING ROOM 3" into words or letters). */
function fpLines(texts){
  const h=texts.filter(t=>t.horiz).sort((a,b)=>(a.y0+a.y1)/2-(b.y0+b.y1)/2||a.x0-b.x0), out=texts.filter(t=>!t.horiz).map(t=>({...t}));
  const open=[];
  for(const t of h){
    const cy=(t.y0+t.y1)/2;
    const L=open.find(l=>Math.abs(l.cy-cy)<0.35*Math.max(l.fh,t.fh)&&t.x0-l.x1<0.7*Math.max(l.fh,t.fh)&&t.x0-l.x1>-0.3*l.fh&&Math.abs(l.fh-t.fh)<0.3*l.fh);
    if(L){L.s+=(t.x0-L.x1>0.15*L.fh?" ":"")+t.s; L.x1=Math.max(L.x1,t.x1); L.y0=Math.min(L.y0,t.y0); L.y1=Math.max(L.y1,t.y1);}
    else{const l={...t,cy}; open.push(l); out.push(l);}
  }
  out.forEach(l=>{l.s=l.s.replace(/\s+/g," ").trim(); l.cx=(l.x0+l.x1)/2; l.cy=(l.y0+l.y1)/2; if(l.horiz){l.ux=1; l.uy=0; l.len=l.x1-l.x0;}});
  return out;
}
function fpBuildMask(){
  const {W,H}=FP, d=$("fpCanvas").getContext("2d",{willReadFrequently:true}).getImageData(0,0,W,H).data;
  const lim=FP_INK[fpCfg().ink]||FP_INK.normal, ink=new Uint8Array(W*H);
  for(let i=0,j=0;i<ink.length;i++,j+=4) if(d[j]*0.3+d[j+1]*0.59+d[j+2]*0.11<lim) ink[i]=1;
  // text is not a wall: clear the glyphs, but keep any line that runs out of the label's box (a door swing or wall under it)
  FP.texts.forEach(t=>{
    const pad=Math.max(2,Math.round(t.fh*0.15));
    const x0=Math.max(0,Math.floor(t.x0)-pad), x1=Math.min(W-1,Math.ceil(t.x1)+pad), y0=Math.max(0,Math.floor(t.y0)-pad), y1=Math.min(H-1,Math.ceil(t.y1)+pad);
    const w=x1-x0+1, h=y1-y0+1; if(w*h>W*H*0.02) return; // a huge "text" box is probably a title block or a glyph-drawn plan
    const seen=new Uint8Array(w*h), comp=[];
    for(let j=0;j<h;j++) for(let i=0;i<w;i++){
      if(seen[j*w+i]||!ink[(y0+j)*W+x0+i]) continue;
      comp.length=0; let edge=false; const st=[i,j]; seen[j*w+i]=1;
      while(st.length){
        const b=st.pop(), a=st.pop(); comp.push(a,b);
        if(a===0||b===0||a===w-1||b===h-1) edge=true;
        for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++){
          const aa=a+dx, bb=b+dy; if(aa<0||bb<0||aa>=w||bb>=h) continue;
          const q=bb*w+aa; if(!seen[q]&&ink[(y0+bb)*W+x0+aa]){seen[q]=1; st.push(aa,bb);}
        }
      }
      if(!edge) for(let q=0;q<comp.length;q+=2) ink[(y0+comp[q+1])*W+x0+comp[q]]=0;
    }
  });
  FP.ink=ink; FP.dil=new Map(); FP.stamp=new Int32Array(W*H); FP.gen=0;
}
/* Walls thickened by r pixels (square max filter, two passes). */
function fpMask(r){
  if(r<=0) return FP.ink;
  if(FP.dil.has(r)) return FP.dil.get(r);
  const {W,H}=FP, src=FP.ink, tmp=new Uint8Array(W*H), out=new Uint8Array(W*H);
  for(let y=0;y<H;y++){
    const o=y*W; let c=0;
    for(let x=0;x<Math.min(r,W);x++) c+=src[o+x];
    for(let x=0;x<W;x++){ if(x+r<W) c+=src[o+x+r]; if(x-r-1>=0) c-=src[o+x-r-1]; tmp[o+x]=c?1:0; }
  }
  for(let x=0;x<W;x++){
    let c=0;
    for(let y=0;y<Math.min(r,H);y++) c+=tmp[y*W+x];
    for(let y=0;y<H;y++){ if(y+r<H) c+=tmp[(y+r)*W+x]; if(y-r-1>=0) c-=tmp[(y-r-1)*W+x]; out[y*W+x]=c?1:0; }
  }
  FP.dil.set(r,out); return out;
}
const fpLevels=()=>{const b=Math.max(1,Math.round(Math.max(FP.W,FP.H)/2100)); return [1,2.5,5,8,12,18,24].map(f=>Math.round(b*f));};

/* Flood fill from (sx,sy). Returns the free area's pixel count and box, or {leak:true} if it reaches the page edge
   or grows past a quarter of the page. */
function fpFill(mask,sx,sy,lim){
  const {W,H}=FP, st=FP.stamp, g=++FP.gen, stack=[sx,sy]; lim=lim||W*H*0.25;
  let n=0,x0=sx,x1=sx,y0=sy,y1=sy;
  const rows=new Int32Array(H), cols=new Int32Array(W+1); // cols as a difference array
  while(stack.length){
    const y=stack.pop(), x=stack.pop(), o=y*W;
    if(mask[o+x]||st[o+x]===g) continue;
    let l=x, r=x;
    while(l>0&&!mask[o+l-1]&&st[o+l-1]!==g) l--;
    while(r<W-1&&!mask[o+r+1]&&st[o+r+1]!==g) r++;
    st.fill(g,o+l,o+r+1);
    n+=r-l+1; rows[y]+=r-l+1; cols[l]++; cols[r+1]--; if(l<x0)x0=l; if(r>x1)x1=r; if(y<y0)y0=y; if(y>y1)y1=y;
    if(l===0||r===W-1||y===0||y===H-1||n>lim) return {leak:true};
    for(const ny of [y-1,y+1]){
      const oo=ny*W; let run=false;
      for(let xx=l;xx<=r;xx++){
        const free=!mask[oo+xx]&&st[oo+xx]!==g;
        if(free&&!run){stack.push(xx,ny); run=true;} else if(!free) run=false;
      }
    }
  }
  // trim bulges (a door swing that opens out of a neighbouring room): keep rows/columns at least 40 % full
  for(let x=1;x<=W;x++) cols[x]+=cols[x-1];
  let mr=0, mc=0; for(let y=y0;y<=y1;y++) mr=Math.max(mr,rows[y]); for(let x=x0;x<=x1;x++) mc=Math.max(mc,cols[x]);
  let ty0=y0, ty1=y1, tx0=x0, tx1=x1;
  while(ty0<ty1&&rows[ty0]<0.4*mr) ty0++; while(ty1>ty0&&rows[ty1]<0.4*mr) ty1--;
  while(tx0<tx1&&cols[tx0]<0.4*mc) tx0++; while(tx1>tx0&&cols[tx1]<0.4*mc) tx1--;
  return {n,x0,y0,x1,y1,tx0,ty0,tx1,ty1};
}
function fpFree(mask,x,y,rad){
  const {W,H}=FP; x=Math.round(x); y=Math.round(y);
  for(let d=0;d<=rad;d++) for(let dy=-d;dy<=d;dy++) for(let dx=-d;dx<=d;dx++){
    if(Math.max(Math.abs(dx),Math.abs(dy))!==d) continue;
    const xx=x+dx, yy=y+dy;
    if(xx>0&&yy>0&&xx<W-1&&yy<H-1&&!mask[yy*W+xx]) return [xx,yy];
  }
  return null;
}
/* The room around a point (or around a label box: several seeds, so a label written on the table still finds the room).
   Tries the thinnest walls first; thicker walls only when the fill escapes or doesn't look like a room. */
function fpRoomAt(seeds,fh){
  const maxA=FP.W*FP.H*0.08, minA=Math.max(400,30*fh*fh), at=seeds[0];
  let loose=null;
  for(const r of fpLevels()){
    const m=fpMask(r), g0=FP.gen; let best=null;
    for(const [sx,sy] of seeds){
      const p=fpFree(m,sx,sy,Math.max(3,Math.round(fh*1.5))); if(!p||FP.stamp[p[1]*FP.W+p[0]]>g0) continue; // already filled from another seed
      const f=fpFill(m,p[0],p[1],maxA*1.05); if(f.leak) continue;
      const bw=f.tx1-f.tx0+1+2*r, bh=f.ty1-f.ty0+1+2*r, fill=f.n/((f.x1-f.x0+1)*(f.y1-f.y0+1));
      const res={x0:f.tx0-r,y0:f.ty0-r,x1:f.tx1+r,y1:f.ty1+r,area:bw*bh,fill,r};
      if(Math.max(bw,bh)>5*Math.min(bw,bh)) continue; // a corridor, not a room
      if(at[0]<res.x0||at[0]>res.x1||at[1]<res.y0||at[1]>res.y1) continue; // the room must contain its label (or the click)
      if(!loose||res.area>loose.area) loose=res;
      if(res.area<minA||res.area>maxA||fill<(r>fpLevels()[3]?0.25:0.4)) continue; // thick walls leave a ring round the furniture
      if(!best||res.area>best.area) best=res;
    }
    if(best) return best;
  }
  return loose&&loose.area>=minA?{...loose,odd:true}:null;
}

/* ---------- labels ---------- */
function fpKwRe(){
  const w=(fpCfg().kw||"").split(/[,;]+/).map(s=>s.trim()).filter(Boolean)
    .map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/\s+/g,"\\s*"));
  return w.length?new RegExp(`(^|[^a-z])(${w.join("|")})(?![a-z])`,"i"):null;
}
const FP_SEATS=/(\d{1,3})\s*(?:-\s*)?(?:pax|seats?|seater|persons?|people|ppl|person|p)(?![a-z])/i;
const FP_AREA=/(\d+(?:[.,]\d+)?)\s*(?:m²|m2|sq\.?\s?m|sqm)(?![a-z])/i;
const FP_SQFT=/(\d+(?:[.,]\d+)?)\s*(?:sq\.?\s?ft|ft²|sf)(?![a-z])/i;
const fpTitle=s=>s===s.toUpperCase()?s.toLowerCase().replace(/(^|[\s\-(/])([a-z])/g,(m,a,b)=>a+b.toUpperCase()).replace(/\b(Vc|Mr|Av|It)\b/g,x=>x.toUpperCase()):s;
/* Furniture and fittings whose notes contain a room word ("WRITABLE BOARD", "DISCUSSION TABLE", "OPEN COLLABORATION"). */
const FP_SKIP=/wash|toilet|w\.?c\b|white\s*board|writable|wall\s*board|games?\b|open\s+collab|pouf|rack|partition|glass|screen|tv\b|panel/i;
/* A printed room size: "4.3 X 7.1 MTR", "4.3m x 7.1m", "4.30 × 7.10". */
const FP_DIMS=/(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:m|mtrs?|meters?|metres?)?\s*[x×*]\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:m|mtrs?|meters?|metres?)\b|(\d{1,2}[.,]\d{1,2})\s*[x×]\s*(\d{1,2}[.,]\d{1,2})/i;
function fpLabels(){
  const re=fpKwRe(); if(!re) return [];
  const used=new Set(), out=[];
  // biggest text first: room names are usually larger than furniture notes
  const order=FP.lines.map((L,i)=>i).filter(i=>re.test(FP.lines[i].s)&&FP.lines[i].s.length<=60).sort((a,b)=>FP.lines[b].fh-FP.lines[a].fh);
  for(const i of order){
    const L=FP.lines[i]; if(used.has(i)||FP_SKIP.test(L.s)) continue;
    const fh=L.fh, ux=L.ux??1, uy=L.uy??0, half=(L.len||L.x1-L.x0)/2;
    // neighbours in the label's own frame (works for rotated text): along the text and "down" from it
    const frame=c=>{const dx=c.cx-L.cx, dy=c.cy-L.cy; return {along:dx*ux+dy*uy, down:-dx*uy+dy*ux};};
    const near=FP.lines.map((c,j)=>[c,j,frame(c)]).filter(([c,j,f])=>j===i||(f.down>-2.6*fh&&f.down<4.2*fh&&Math.abs(f.along)<half+2*fh&&c.s.length<40));
    const below=near.filter(([c,j,f])=>f.down>0.5*fh).sort((a,b)=>a[2].down-b[2].down).map(([c])=>c);
    if(below[0]&&/^tables?$/i.test(below[0].s)) continue; // "DISCUSSION / TABLE" is furniture
    near.forEach(([,j])=>used.add(j));
    const txt=near.map(([c])=>c.s).join(" | ");
    let name=L.s.replace(FP_SEATS,"").replace(FP_AREA,"").replace(FP_DIMS,"").replace(/[|,;:]+\s*$/,"").trim();
    if(below[0]&&/^(?:(?:room|no\.?|#)\s*)?[A-Z]{0,4}[-\s.]?\d{1,4}[A-Z]?$/i.test(below[0].s)&&!/\d/.test(name)) name+=" "+below[0].s;
    const sm=txt.match(FP_SEATS), am=txt.match(FP_AREA), fm=!am&&txt.match(FP_SQFT), dm=txt.match(FP_DIMS);
    const num=v=>parseFloat(String(v).replace(",","."));
    const dims=dm?[num(dm[1]??dm[3]),num(dm[2]??dm[4])].filter(v=>v>=1&&v<=60):null;
    const box=near.reduce((b,[c])=>({x0:Math.min(b.x0,c.x0),y0:Math.min(b.y0,c.y0),x1:Math.max(b.x1,c.x1),y1:Math.max(b.y1,c.y1)}),{x0:L.x0,y0:L.y0,x1:L.x1,y1:L.y1});
    out.push({name:fpTitle(name||L.s),seats:sm?+sm[1]:null,area:am?num(am[1]):fm?num(fm[1])*0.0929:null,dims:dims&&dims.length===2?dims:null,
      cx:L.cx,cy:L.cy,fh,box});
  }
  return out;
}
/* Seeds around a label. A seed only counts if the straight path from the label crosses no wall: at most one thin line
   (a table edge or a door swing). A wall is two lines (hollow) or one thick band (filled). */
function fpSeeds(lb){
  const {cx,cy,fh,box}=lb, h=box.y1-box.y0, w=box.x1-box.x0;
  return [[cx,cy],[cx,box.y0-fh],[cx,box.y1+fh],[box.x0-fh,cy],[box.x1+fh,cy],
    [cx,box.y0-3*fh],[cx,box.y1+3*fh],[box.x0-3*fh,cy],[box.x1+3*fh,cy],[cx,cy-h-6*fh],[cx,cy+h+6*fh],[cx-w-6*fh,cy],[cx+w+6*fh,cy]]
    .filter(([x,y],i)=>i===0||fpOpenPath(cx,cy,x,y,fh,box));
}
function fpOpenPath(x0,y0,x1,y1,fh,box){
  const {W,H,ink}=FP, n=Math.ceil(Math.hypot(x1-x0,y1-y0)), thin=Math.max(3,fh*0.2), p=Math.max(2,fh*0.2);
  let runs=0, len=0, prev=0;
  for(let i=0;i<=n;i++){
    const x=Math.round(x0+(x1-x0)*i/n), y=Math.round(y0+(y1-y0)*i/n);
    if(x<1||y<1||x>=W-1||y>=H-1) return false;
    if(box&&x>=box.x0-p&&x<=box.x1+p&&y>=box.y0-p&&y<=box.y1+p){prev=0; continue;} // the label's own letters don't count
    const v=ink[y*W+x];
    if(v){ if(!prev){runs++; len=0;} if(++len>thin||runs>1) return false; }
    prev=v;
  }
  return true;
}

/* ---------- detection ---------- */
async function fpDetect(){
  if(!FP.pdf) return;
  const pg=FP.page, labels=fpLabels();
  const done=new Set(FP.rooms.filter(R=>R.page===pg&&R.how==="label"&&R.done).map(R=>R.name)); // keep Done marks when searching again
  FP.rooms=FP.rooms.filter(R=>R.page!==pg||R.how!=="label");
  if(!labels.length){
    fpAutoScale(); fpTable(); fpDraw();
    fpMsg(FP.texts.length?`No meeting-room names found on page ${pg}. Check "Room names to look for", or use Add room and click inside each room.`
      :`Page ${pg} has no text layer (a scanned plan?). Use Add room and click inside each meeting room, then Measure to set the scale.`);
    return;
  }
  let i=0;
  for(const lb of labels){
    if(++i%3===0){fpMsg(`Finding rooms… ${i} / ${labels.length}`); await fpTick();}
    const px=fpRoomAt(fpSeeds(lb),lb.fh);
    const dup=px&&FP.rooms.find(R=>R.page===pg&&R.px&&Math.abs(R.px.x0-px.x0)<4&&Math.abs(R.px.y0-px.y0)<4&&Math.abs(R.px.x1-px.x1)<4&&Math.abs(R.px.y1-px.y1)<4);
    if(dup){dup.alias=(dup.alias||[]).concat(lb.name); continue;}
    FP.rooms.push(fpNewRoom({name:lb.name,how:"label",px,lb,done:done.has(lb.name),seatsLbl:lb.seats,area:lb.area,dimsLbl:lb.dims}));
  }
  fpAutoScale(); fpRefresh();
  const ok=FP.rooms.filter(R=>R.page===pg&&R.how==="label"&&R.px).length, miss=labels.length-ok;
  fpMsg(`Page ${pg}: ${labels.length} meeting-room name${labels.length>1?"s":""} found, ${ok} room${ok===1?"":"s"} outlined`+
    (miss>0?`, ${miss} not outlined (marked ?; draw them or click inside with Add room)`:"")+
    (FP.pg[pg].mpp?". Check each outline, the scale and the seats.":". This plan has no scale: type one room's real width (W) or length (L) in the table, or use Measure."));
}
function fpNewRoom(o){
  return Object.assign({id:FP.nextId++,page:FP.page,on:true,done:false,swap:false,manual:false,W:null,D:null,seats:null,seatsSrc:"",dev:null,devAuto:true},o);
}
/* Scale: measurement > typed 1:N > room areas printed on the plan (checked against a 1:N note) > 1:N note. */
function fpAutoScale(){
  const P=FP.pg[FP.page]; if(P.how!=="auto") return;
  const cnt={};
  FP.lines.forEach(l=>{const m=l.s.match(/(?:^|[^\d.])1\s*:\s*(\d{2,4})(?!\d)/); if(m&&+m[1]>=20&&+m[1]<=2000) cnt[m[1]]=(cnt[m[1]]||0)+1;});
  const N=+(Object.entries(cnt).sort((a,b)=>b[1]-a[1])[0]||[0])[0]||null, mppN=N?N*0.0254/72/FP.k:null;
  // sizes printed on the plan ("4.3 X 7.1 MTR") or areas ("24 m²") against the outlines
  const est=FP.rooms.filter(R=>R.page===FP.page&&R.px&&!R.px.odd&&(R.area||R.dimsLbl)).map(R=>{
    const w=R.px.x1-R.px.x0, h=R.px.y1-R.px.y0;
    if(R.dimsLbl){const [a,b]=[...R.dimsLbl].sort((p,q)=>p-q); return (a/Math.min(w,h)+b/Math.max(w,h))/2;}
    return Math.sqrt(R.area/(w*h));
  }).sort((a,b)=>a-b);
  const mppA=est.length?est[est.length>>1]:null;
  if(mppA&&mppN) Object.assign(P,Math.abs(mppA/mppN-1)<0.15?{mpp:mppN,src:`1:${N} note on the drawing (matches the room areas)`}
    :{mpp:mppA,src:`room sizes printed on the plan (${est.length}); the 1:${N} note doesn't match this page size`});
  else if(mppA) Object.assign(P,{mpp:mppA,src:`room sizes printed on the plan (${est.length} room${est.length>1?"s":""})`});
  else if(mppN) Object.assign(P,{mpp:mppN,src:`1:${N} note on the drawing`});
  else Object.assign(P,{mpp:null,src:"unknown: type the drawing scale or use Measure"});
}
function fpScaleUi(){
  const P=FP.pg[FP.page]||{};
  $("fpRatio").value=P.mpp?Math.round(P.mpp*FP.k*72/0.0254):"";
  $("fpScaleSrc").textContent=FP.pdf?(P.mpp?`${(P.mpp*1000).toFixed(1)} mm per pixel · from ${P.src}`:"Scale unknown: type the drawing scale or use Measure"):"";
  $("fpScaleSrc").classList.toggle("bad",!!FP.pdf&&!P.mpp);
}

/* ---------- sizing, seats and devices ---------- */
/* Table width and display-to-table gap for n seats: the preset values, with the gap shortened (to 1 m) in a short room. */
function fpTw(n,D){
  const [tw,gap]=n<=4?[1,1.2]:n<=6?[1.1,1.3]:n<=10?[1.2,1.5]:n<=16?[1.4,1.8]:[1.6,2];
  const far=n>=5?(n>=16?2:1):0, len=Math.max(1.2,Math.ceil((n-far)/2)*0.75+0.3);
  return [tw,D?Math.max(1,Math.min(gap,Math.floor((D-len-0.9)*20+1e-6)/20)):gap];
}
function fpFits(W,D,n){const keep=S, [tw,gap]=fpTw(n,D); S=Object.assign({},keep,{W,D,seats:n,tw,gap}); try{return boardLayout().fits;}finally{S=keep;}}
function fpEstSeats(W,D){for(let n=24;n>=2;n--) if(fpFits(W,D,n)) return n; return 2;}
function fpPick(seats,D){
  const c=fpCfg(); let list=CATALOG.filter(d=>d.v===c.vendor&&d.cap>2);
  const bars=list.filter(d=>!d.board), boards=list.filter(d=>d.board);
  list=c.type==="board"?(boards.length?boards:bars):(bars.length?bars:boards);
  list.sort((a,b)=>a.cap-b.cap||specs[a.id].reach-specs[b.id].reach);
  return (list.find(d=>d.cap>=seats&&specs[d.id].reach>=D-0.6)||list.find(d=>d.cap>=seats)||list[list.length-1]).id;
}
function fpSize(R){
  const P=FP.pg[R.page];
  if(!R.manual){
    if(R.dimsLbl){ // the size printed on the plan wins over the measured outline
      const lo=Math.min(...R.dimsLbl), hi=Math.max(...R.dimsLbl); R.W=R.swap?hi:lo; R.D=R.swap?lo:hi;
    }else if(R.px&&P&&P.mpp){
      const a=(R.px.x1-R.px.x0)*P.mpp, b=(R.px.y1-R.px.y0)*P.mpp, lo=fpR1(Math.min(a,b)), hi=fpR1(Math.max(a,b));
      R.W=R.swap?hi:lo; R.D=R.swap?lo:hi;
    }else{R.W=null; R.D=null;}
  }
  if(R.seatsSrc!=="user"){
    if(R.seatsLbl){R.seats=R.seatsLbl; R.seatsSrc="label";}
    else if(R.W&&R.D){R.seats=fpEstSeats(R.W,R.D); R.seatsSrc="est";}
    else{R.seats=null; R.seatsSrc="";}
  }
  if(R.devAuto) R.dev=R.seats&&R.D?fpPick(R.seats,R.D):null;
  R.warn=[];
  if(!R.px&&!R.manual&&!R.dimsLbl) R.warn.push("Not outlined: draw it, or use Add room and click inside it");
  if(R.dimsLbl&&R.px&&P&&P.mpp&&!R.manual){
    const a=(R.px.x1-R.px.x0)*P.mpp, b=(R.px.y1-R.px.y0)*P.mpp, lo=Math.min(a,b), hi=Math.max(a,b);
    if(Math.abs(lo/Math.min(...R.dimsLbl)-1)>0.2||Math.abs(hi/Math.max(...R.dimsLbl)-1)>0.2)
      R.warn.push(`The outline measures ${fpR1(lo)} × ${fpR1(hi)} m but the plan says ${Math.min(...R.dimsLbl)} × ${Math.max(...R.dimsLbl)} m: the plan's size is used`);
  }
  if(R.px&&R.px.odd) R.warn.push("Outline may be wrong (not rectangular, or it escaped through an opening): check the size");
  if(R.W&&R.D&&R.seats&&!fpFits(R.W,R.D,R.seats)) R.warn.push(`${R.seats} seats at one table don't fit ${R.W} × ${R.D} m`);
  const d=R.dev&&byId(R.dev);
  if(d&&R.seats>d.cap) R.warn.push(`More seats than the ${d.name} is rated for (${d.cap})`);
  else if(R.px&&R.px.r>fpLevels()[3]) R.warn.push("Outline closed an open doorway: check it covers the whole room");
  if(R.W&&R.D&&R.W*R.D<4) R.warn.push("Very small for a meeting room: check the outline (or use Draw room)");
  else if(R.W&&R.D&&(R.W<1.8||R.D>25)) R.warn.push("Unusual size: check the scale");
}
function fpRefresh(){FP.rooms.forEach(fpSize); fpScaleUi(); fpTable(); fpDraw();}

/* ---------- drawing ---------- */
function fpDraw(){
  const svg=$("fpSvg"); if(!FP.W){svg.innerHTML=""; return;}
  svg.setAttribute("viewBox",`0 0 ${FP.W} ${FP.H}`);
  const fs=Math.max(FP.W,FP.H)/95, ns=' vector-effect="non-scaling-stroke"';
  let h="";
  FP.rooms.forEach((R,i)=>{
    if(R.page!==FP.page) return;
    const cls=`fp-r${R.on?"":" off"}${R.done?" done":""}${R.warn&&R.warn.length?" warn":""}${FP.sel===R.id?" sel":""}`;
    if(R.px){
      const {x0,y0,x1,y1}=R.px;
      h+=`<g class="${cls}" data-id="${R.id}"><rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}"${ns}/>`;
      const W=x1-x0, H=y1-y0, wide=W>=H; // display wall: short side unless swapped
      const dw=(wide!==R.swap)?[x0,y0,x0,y1]:[x0,y0,x1,y0];
      h+=`<line class="fp-disp" x1="${dw[0]}" y1="${dw[1]}" x2="${dw[2]}" y2="${dw[3]}"${ns}/>`;
      h+=`<text x="${x0+fs*0.4}" y="${y0+fs*1.1}" font-size="${fs}">${i+1}${R.done?" ✓":""}</text></g>`;
    }else if(R.lb){
      h+=`<g class="${cls} miss" data-id="${R.id}"><circle cx="${R.lb.cx}" cy="${R.lb.cy}" r="${fs*0.9}"${ns}/><text x="${R.lb.cx}" y="${R.lb.cy+fs*0.35}" font-size="${fs}" text-anchor="middle">${i+1}?</text></g>`;
    }
  });
  if(FP.pts.length){
    const [a,b]=FP.pts;
    h+=`<g class="fp-meas">${FP.pts.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="${fs*0.3}"/>`).join("")}${b?`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"${ns}/>`:""}</g>`;
  }
  if(FP.drag){const d=FP.drag; h+=`<rect class="fp-drag" x="${Math.min(d.x0,d.x1)}" y="${Math.min(d.y0,d.y1)}" width="${Math.abs(d.x1-d.x0)}" height="${Math.abs(d.y1-d.y0)}"${ns}/>`;}
  svg.innerHTML=h;
}
function fpZoom(z){
  FP.zoom=Math.max(0.5,Math.min(8,z));
  const view=$("fpView"), st=$("fpStage");
  st.style.width=Math.round((view.clientWidth-4)*FP.zoom)+"px";
}
function fpPt(e){const r=$("fpStage").getBoundingClientRect(); return [(e.clientX-r.left)/r.width*FP.W,(e.clientY-r.top)/r.height*FP.H];}
function fpSetMode(m){
  FP.mode=m; FP.pts=[]; FP.drag=null; $("fpMeasureBox").hidden=true;
  document.querySelectorAll("#fpMode button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.m===m));
  $("fpMeasure").setAttribute("aria-pressed",m==="measure");
  $("fpStage").dataset.mode=m;
  fpMsg({click:"Click inside a meeting room to outline it.",draw:"Drag a rectangle over the room's inside wall faces.",
    measure:"Click two points whose real distance you know (a dimension line or a wall length).",
    "":""}[m]||"");
  fpDraw();
}
function fpSelect(id,scroll){
  FP.sel=id; fpDraw();
  document.querySelectorAll("#fpTbl tbody tr").forEach(tr=>tr.classList.toggle("sel",+tr.dataset.id===id));
  const R=FP.rooms.find(r=>r.id===id); if(!R) return;
  if(scroll==="row"){const tr=document.querySelector(`#fpTbl tr[data-id="${id}"]`); if(tr) tr.scrollIntoView({block:"nearest"});}
  if(scroll==="plan"&&R.page===FP.page){
    const p=R.px||(R.lb&&{x0:R.lb.cx,x1:R.lb.cx,y0:R.lb.cy,y1:R.lb.cy}); if(!p) return;
    const v=$("fpView"), s=$("fpStage").getBoundingClientRect().width/FP.W;
    v.scrollTo({left:(p.x0+p.x1)/2*s-v.clientWidth/2,top:(p.y0+p.y1)/2*s-v.clientHeight/2,behavior:"smooth"});
  }
}

/* ---------- room table ---------- */
function fpTable(){
  fpKeep();
  const tb=$("fpTbl").tBodies[0], list=FP.rooms;
  $("fpCount").textContent=list.length?`${list.filter(R=>R.on).length} of ${list.length} rooms selected · ${list.filter(R=>R.done).length} done`:"";
  if(!list.length){tb.innerHTML=`<tr><td colspan="9" class="hint">${FP.pdf?"No rooms yet.":"Open a PDF floor plan to start."}</td></tr>`; return;}
  tb.innerHTML=list.map((R,i)=>{
    const w=R.warn&&R.warn.length?`<span class="fp-w" title="${esc(R.warn.join("\n"))}">⚠</span>`:"";
    const pg=FP.pages>1?` <span class="hint">p${R.page}</span>`:"";
    return `<tr data-id="${R.id}" class="${FP.sel===R.id?"sel":""}">
      <td><input type="checkbox" data-k="on" ${R.on?"checked":""} aria-label="Include room ${i+1}"></td>
      <td class="fp-n">${i+1}${w}</td>
      <td><input data-k="name" value="${esc(R.name)}" aria-label="Room name">${pg}</td>
      <td><input type="number" data-k="W" min="1" max="40" step="0.1" value="${R.W??""}" aria-label="Width at the display wall (m)"></td>
      <td><input type="number" data-k="D" min="1" max="40" step="0.1" value="${R.D??""}" aria-label="Length away from the display (m)"></td>
      <td><input type="number" data-k="seats" min="1" max="60" step="1" value="${R.seats??""}" aria-label="Seats" title="${R.seatsSrc==="label"?"From the plan":R.seatsSrc==="est"?"Estimated from the room size":"Entered"}" class="${R.seatsSrc==="est"?"est":""}"></td>
      <td><select data-k="dev" aria-label="Device">${R.dev?"":`<option value="">—</option>`}${deviceOptions(R.dev)}</select></td>
      <td class="fp-dn"><input type="checkbox" data-k="done" ${R.done?"checked":""} aria-label="Room ${i+1} done" title="Mark this room as done"></td>
      <td class="fp-act"><button class="mini" data-k="swap" title="Put the display on the other wall (swaps width and length)">↻</button><button class="mini" data-k="open" title="Open this room in the planner">Open</button><button class="mini" data-k="del" title="Remove">✕</button></td></tr>`;
  }).join("");
}
function fpRowEvent(e){
  const tr=e.target.closest("tr[data-id]"); if(!tr) return;
  const R=FP.rooms.find(r=>r.id===+tr.dataset.id), k=e.target.dataset.k; if(!R) return;
  if(e.type==="click"){
    if(k==="del"){FP.rooms=FP.rooms.filter(r=>r!==R); fpRefresh(); return;}
    if(k==="swap"){if(R.manual){[R.W,R.D]=[R.D,R.W];} R.swap=!R.swap; fpSize(R); fpTable(); fpDraw(); return;}
    if(k==="open"){fpOpenRoom(R); return;}
    if(!k||e.target.tagName==="TD"){if(R.page!==FP.page) fpShowPage(R.page,false).then(()=>fpSelect(R.id,"plan")); else fpSelect(R.id,"plan");}
    return;
  }
  const v=e.target.type==="checkbox"?e.target.checked:e.target.value;
  if(k==="on"){R.on=v; fpTable(); fpDraw(); return;}
  if(k==="done"){R.done=v; fpTable(); fpDraw(); return;}
  if(k==="name"){R.name=v; fpKeep(); return;}
  if(k==="W"||k==="D"){
    const n=parseFloat(v), P=FP.pg[R.page];
    if(n>0&&P&&!P.mpp&&R.px&&!R.dimsLbl){ // no scale yet: this room's real size sets the scale for the page
      const w=R.px.x1-R.px.x0, h=R.px.y1-R.px.y0, side=(k==="W")!==R.swap?Math.min(w,h):Math.max(w,h);
      Object.assign(P,{mpp:n/side,src:`the size you typed for ${R.name}`,how:"typed"});
      fpRefresh(); fpMsg(`Scale set from ${R.name}: every outlined room on this page is now sized.`); return;
    }
    if(n>0){R.manual=true; R[k]=fpR1(n);}
  }
  if(k==="seats"){const n=parseInt(v,10); if(n>0){R.seats=n; R.seatsSrc="user";}}
  if(k==="dev"&&v){R.dev=v; R.devAuto=false;}
  fpSize(R); fpTable(); fpDraw();
}

/* ---------- plan clicks ---------- */
function fpDown(e){
  if(!FP.W||e.button!==0) return;
  const p=fpPt(e);
  if(FP.mode==="draw"){FP.drag={x0:p[0],y0:p[1],x1:p[0],y1:p[1]}; e.preventDefault(); return;}
}
function fpMove(e){if(FP.drag){const p=fpPt(e); FP.drag.x1=p[0]; FP.drag.y1=p[1]; fpDraw();}}
function fpUp(e){
  const p=fpPt(e);
  if(FP.drag){
    const d=FP.drag; FP.drag=null;
    if(Math.abs(d.x1-d.x0)>8&&Math.abs(d.y1-d.y0)>8){
      const px={x0:Math.min(d.x0,d.x1),y0:Math.min(d.y0,d.y1),x1:Math.max(d.x0,d.x1),y1:Math.max(d.y0,d.y1),r:0};
      fpPlaceRoom(px,"draw",[(px.x0+px.x1)/2,(px.y0+px.y1)/2]);
    }else fpDraw();
    return;
  }
  if(FP.mode==="click"){
    const fh=Math.max(FP.W,FP.H)/400, px=fpRoomAt([[p[0],p[1]]],fh);
    if(!px){fpMsg("Couldn't find closed walls around that point. Use Draw room instead."); return;}
    fpPlaceRoom(px,"click",p); return;
  }
  if(FP.mode==="measure"){
    FP.pts=FP.pts.length>=2?[p]:[...FP.pts,p]; fpDraw();
    if(FP.pts.length===2){$("fpMeasureBox").hidden=false; $("fpDist").focus(); fpMsg("Type the real distance between the two points in metres, then Set.");}
    return;
  }
  // select mode: pick the smallest room under the pointer
  const hit=FP.rooms.filter(R=>R.page===FP.page&&R.px&&p[0]>=R.px.x0&&p[0]<=R.px.x1&&p[1]>=R.px.y0&&p[1]<=R.px.y1)
    .sort((a,b)=>(a.px.x1-a.px.x0)*(a.px.y1-a.px.y0)-(b.px.x1-b.px.x0)*(b.px.y1-b.px.y0))[0];
  if(hit) fpSelect(hit.id,"row");
}
/* A clicked or drawn outline either completes a label that wasn't outlined (the nearest one inside it) or adds a room. */
function fpPlaceRoom(px,how,at){
  const miss=FP.rooms.find(R=>R.page===FP.page&&!R.px&&R.lb&&R.lb.cx>=px.x0&&R.lb.cx<=px.x1&&R.lb.cy>=px.y0&&R.lb.cy<=px.y1);
  let R=miss;
  if(R){R.px=px;}
  else{
    const near=FP.lines.filter(l=>l.cx>=px.x0&&l.cx<=px.x1&&l.cy>=px.y0&&l.cy<=px.y1&&/[a-z]{3}/i.test(l.s)&&l.s.length<40)
      .sort((a,b)=>Math.hypot(a.cx-at[0],a.cy-at[1])-Math.hypot(b.cx-at[0],b.cy-at[1]))[0];
    R=fpNewRoom({name:near?fpTitle(near.s):`Room ${FP.rooms.length+1}`,how,px});
    FP.rooms.push(R);
  }
  if(FP.pg[FP.page].how==="auto") fpAutoScale();
  fpRefresh(); fpSelect(R.id,"row");
  fpMsg(`${R.name}: outlined${R.W?` (${R.W} × ${R.D} m)`:""}.${R.warn.length?" ⚠ "+R.warn[0]+".":""} Click another room, or switch back to Select.`);
}
function fpSetScale(mpp,src,how){
  const P=FP.pg[FP.page]; Object.assign(P,{mpp,src,how});
  FP.rooms.filter(R=>R.page===FP.page).forEach(R=>{R.manual=false;});
  fpRefresh();
}

/* ---------- output ---------- */
function fpWith(R,fn){
  const keep=S, [tw,gap]=fpTw(R.seats,R.D), c=fpCfg();
  S=JSON.parse(JSON.stringify(keep));
  Object.assign(S,{name:R.name,W:R.W,D:R.D,H:+c.ceil||2.8,seats:R.seats,layout:"board",preset:"",tw,gap,compare:false,dual:false});
  delete S.vrc; S.dev=[R.dev,keep.dev[1]]; S.ext=[[],[]];
  S.audio=JSON.parse(JSON.stringify(DEFAULTS.audio)); S.power=JSON.parse(JSON.stringify(DEFAULTS.power));
  try{return fn();}finally{S=keep;}
}
function fpOpenRoom(R){
  if(!R.W||!R.D||!R.seats||!R.dev){fpMsg(`${R.name} has no size yet: set the scale, or type its width and length.`); return;}
  const [tw,gap]=fpTw(R.seats,R.D);
  Object.assign(S,{name:R.name,W:R.W,D:R.D,H:+fpCfg().ceil||S.H,seats:R.seats,layout:"board",preset:"",tw,gap});
  delete S.vrc; S.dev[0]=R.dev; S.ext[0]=[]; S.audio[0]=JSON.parse(JSON.stringify(DEFAULTS.audio[0]));
  syncInputs(); buildPlans(); render(); save();
  $("fpDlg").close();
  status(`Opened "${R.name}" from the floor plan: ${R.W} × ${R.D} m, ${R.seats} seats, ${byId(R.dev).v} ${byId(R.dev).name}.`);
}
const fpCsv=rows=>rows.map(r=>r.map(v=>{const s=v==null?"":String(v); return /[",\n;]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;}).join(",")).join("\r\n");
function fpBuild(){
  const list=FP.rooms.filter(R=>R.on&&R.W&&R.D&&R.seats&&R.dev);
  const files=[], used=new Set(), sum=[], per=[], tot=new Map();
  const fname=n=>{const b=n.replace(/[\\/:*?"<>|]+/g,"").trim()||"Room"; let f=b, i=2; while(used.has(f.toLowerCase())) f=`${b} (${i++})`; used.add(f.toLowerCase()); return f;};
  list.forEach(R=>fpWith(R,()=>{
    const d=byId(R.dev), L=layout(), A=analyse(d,L,0), file=fname(R.name)+".vrc.json";
    files.push({name:file,text:JSON.stringify(buildVrc(0),null,5)});
    const n=A.seats.length;
    sum.push([R.name,R.done?"Yes":"",FP.pages>1?R.page:"",R.W,R.D,fpR1(R.W*R.D),R.seats,{label:"plan",est:"estimated",user:"entered"}[R.seatsSrc]||"",
      `${d.v} ${d.name}`,d.board?`Built in (${d.board}")`:`${A.rec}"${S.dual?" × 2":""}`,`${A.seen}/${n}`,`${A.heardN}/${n}`,file,
      [...(R.warn||[]),...noteList(d,L,A)].join(" · ")]);
    boqRows(d,A).forEach(([item,q,note])=>{
      per.push([R.name,d.v,item,q,note]);
      const key=d.v+"\u0001"+item, t=tot.get(key)||{v:d.v,item,q:0}; t.q+=+q||0; tot.set(key,t);
    });
  }));
  const csv=[[`Floor summary: ${FP.file||"floor plan"}`],[`MeetSpace 3D · ${new Date().toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"})} · ceiling ${fpCfg().ceil} m · scale ${(FP.pg[FP.page]||{}).src||""}`],[],
    ["Room","Done","Page","Width at display (m)","Length (m)","Area (m²)","Seats","Seats from","Device","Display","Seats on camera","Seats heard by mics","VRC file","Notes"],...sum,[],
    ["Combined BOQ"],["Vendor","Item","Qty"],...[...tot.values()].map(t=>[t.v,t.item,t.q]),[],
    ["BOQ by room"],["Room","Vendor","Item","Qty","Note"],...per];
  files.push({name:`${fname((FP.file||"Floor plan")+" - floor summary")}.csv`,text:"\ufeff"+fpCsv(csv)});
  return {files,n:list.length};
}
async function fpGenerate(){
  const skipped=FP.rooms.filter(R=>R.on&&!(R.W&&R.D&&R.seats&&R.dev));
  const {files,n}=fpBuild();
  if(!n){fpMsg(skipped.length?"No room has a size yet: set the scale (type it or use Measure), or type the sizes.":"Tick at least one room."); return;}
  const tail=skipped.length?` Skipped (no size): ${skipped.map(R=>R.name).join(", ")}.`:"";
  try{
    if(Host.api&&Host.api.save_files){
      const r=await Host.api.save_files(files);
      if(r&&r.error){fpMsg(r.error); return;}
      if(r) fpMsg(`Saved ${n} VRC file${n>1?"s":""} and the floor summary to ${r.path}.`+tail);
    }else{
      const a=document.createElement("a"), name=`${(FP.file||"Floor plan").replace(/[\\/:*?"<>|]+/g,"")} - rooms.zip`;
      a.href=URL.createObjectURL(fpZip(files)); a.download=name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),10000);
      fpMsg(`Downloaded ${name}: ${n} VRC file${n>1?"s":""} and the floor summary.`+tail);
    }
  }catch(e){fpMsg("Saving failed: "+(e.message||e));}
}
/* ---------- marked floor plan (PDF) ---------- */
/* The plan pages with the rooms marked (green = done, grey dashes = still to do), then a room list. Every page is drawn on a
   canvas and stored as a JPEG, so room names in any script print correctly. */
const FP_DONE="#1f8a4c", FP_TODO="#5d6b66", FP_FONT='"Segoe UI",system-ui,sans-serif';
function fpClip(ctx,s,w){
  s=String(s); if(ctx.measureText(s).width<=w) return s;
  while(s.length>1&&ctx.measureText(s+"…").width>w) s=s.slice(0,-1);
  return s+"…";
}
const fpDevName=R=>R.dev?`${byId(R.dev).v} ${byId(R.dev).name}`:"";
const fpDate=()=>new Date().toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"});
async function fpPlanPage(n,list){
  const page=await FP.pdf.getPage(n), v1=page.getViewport({scale:1}), k=Math.min(8,FP_MAXPX/Math.max(v1.width,v1.height)), vp=page.getViewport({scale:k});
  const W=Math.floor(vp.width), H=Math.floor(vp.height), u=Math.max(W,H)/100, bar=Math.round(u*2.6), cv=document.createElement("canvas");
  cv.width=W; cv.height=H+bar;
  const ctx=cv.getContext("2d"); ctx.fillStyle="#fff"; ctx.fillRect(0,0,W,H+bar);
  await page.render({canvas:cv,canvasContext:ctx,viewport:vp,background:"#ffffff"}).promise;
  ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=1; ctx.fillStyle="#fff"; ctx.fillRect(0,H,W,bar);
  ctx.textBaseline="middle"; ctx.textAlign="left";
  list.filter(R=>R.page===n).forEach(R=>{
    const col=R.done?FP_DONE:FP_TODO, no=FP.rooms.indexOf(R)+1;
    const p=R.px||(R.lb&&{x0:R.lb.cx-u*3,x1:R.lb.cx+u*3,y0:R.lb.cy-u*1.5,y1:R.lb.cy+u*1.5}); if(!p) return;
    const w=p.x1-p.x0, h=p.y1-p.y0;
    ctx.globalAlpha=R.done?0.2:0.06; ctx.fillStyle=col; ctx.fillRect(p.x0,p.y0,w,h); ctx.globalAlpha=1;
    ctx.strokeStyle=col; ctx.lineWidth=u*(R.done?0.22:0.14); ctx.setLineDash(R.done?[]:[u*0.7,u*0.5]); ctx.strokeRect(p.x0,p.y0,w,h); ctx.setLineDash([]);
    // name tag along the top edge, no wider than the room (but always readable)
    const name=`${no}${R.done?" ✓":""}  ${R.name}`, max=Math.max(w,u*6); let f=Math.min(u*1.1,h*0.2);
    ctx.font=`600 ${f}px ${FP_FONT}`;
    f*=Math.max(0.5,Math.min(1,(max-f)/ctx.measureText(name).width)); ctx.font=`600 ${f}px ${FP_FONT}`; // shrink a long name before cutting it
    const t=fpClip(ctx,name,max-f), tw=Math.min(max,ctx.measureText(t).width+f);
    ctx.fillStyle=col; ctx.fillRect(p.x0,p.y0,tw,f*1.6); ctx.fillStyle="#fff"; ctx.fillText(t,p.x0+f/2,p.y0+f*0.82);
  });
  const f=u*1.05, y=H+bar/2; let x=u;
  ctx.strokeStyle="#cfd8d4"; ctx.lineWidth=Math.max(1,u*0.05); ctx.beginPath(); ctx.moveTo(0,H); ctx.lineTo(W,H); ctx.stroke();
  const on=list.filter(R=>R.page===n), dn=on.filter(R=>R.done).length;
  ctx.font=`600 ${f}px ${FP_FONT}`;
  [[FP_DONE,`Done (${dn})`],[FP_TODO,`To do (${on.length-dn})`]].forEach(([c,s])=>{
    ctx.fillStyle=c; ctx.fillRect(x,y-f/2,f,f); x+=f*1.4; ctx.fillStyle="#17201d"; ctx.fillText(s,x,y); x+=ctx.measureText(s).width+f*1.6;});
  ctx.font=`${f}px ${FP_FONT}`; ctx.textAlign="right"; ctx.fillStyle=FP_TODO;
  ctx.fillText(fpClip(ctx,`${FP.file}${FP.pages>1?` · page ${n}`:""} · ${fpDate()} · MeetSpace 3D`,W-x-u),W-u,y);
  return {cv,w:W/k,h:(H+bar)/k};
}
function fpListPages(list){
  const PW=842, PH=595, z=2.5, M=36, rh=20, top=104, per=Math.floor((PH-top-M)/rh), out=[], dn=list.filter(R=>R.done).length;
  const col=[["#",36,24],["Room",62,220],["Page",288,32],["Size (m)",326,76],["Seats",408,40],["Device",454,250],["Status",712,94]];
  for(let i=0;i<list.length;i+=per){
    const cv=document.createElement("canvas"); cv.width=PW*z; cv.height=PH*z;
    const ctx=cv.getContext("2d"); ctx.scale(z,z); ctx.fillStyle="#fff"; ctx.fillRect(0,0,PW,PH); ctx.textBaseline="middle";
    const put=(s,x,y,w,font,c)=>{ctx.font=`${font} ${FP_FONT}`; ctx.fillStyle=c; ctx.fillText(fpClip(ctx,s,w),x,y);};
    put(`Meeting rooms: ${FP.file}`,M,46,PW-2*M,"600 18px","#17201d");
    put(`${dn} of ${list.length} rooms done · ${fpDate()} · MeetSpace 3D`,M,68,PW-2*M,"11px",FP_TODO);
    col.forEach(([s,x,w])=>put(s,x,top-12,w,"600 10px",FP_TODO));
    ctx.fillStyle="#9aa8a2"; ctx.fillRect(M,top-2,PW-2*M,1);
    list.slice(i,i+per).forEach((R,j)=>{
      const y=top+j*rh, m=y+rh/2;
      if(R.done){ctx.fillStyle="#e6f4ec"; ctx.fillRect(M,y,PW-2*M,rh);}
      [FP.rooms.indexOf(R)+1,R.name,R.page,R.W&&R.D?`${R.W} × ${R.D}`:"Not set",R.seats||"",fpDevName(R)].forEach((s,c)=>put(s,col[c][1],m,col[c][2],"10.5px","#17201d"));
      put(R.done?"✓ Done":"To do",col[6][1],m,col[6][2],"600 10.5px",R.done?FP_DONE:FP_TODO);
      ctx.fillStyle="#e3e9e6"; ctx.fillRect(M,y+rh-0.5,PW-2*M,0.5);
    });
    out.push({cv,w:PW,h:PH});
  }
  return out;
}
/* Minimal PDF writer: one full-page JPEG per page. */
async function fpPdfBlob(pages){
  const enc=new TextEncoder(), parts=[], off=[]; let pos=0;
  const put=d=>{const b=typeof d==="string"?enc.encode(d):d; parts.push(b); pos+=b.length;};
  const obj=(n,d)=>{off[n]=pos; put(`${n} 0 obj\n${d}\nendobj\n`);};
  put("%PDF-1.4\n"); put(new Uint8Array([37,226,227,207,211,10]));
  obj(1,"<</Type/Catalog/Pages 2 0 R>>");
  obj(2,`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_,i)=>`${3+i*3} 0 R`).join(" ")}]>>`);
  for(let i=0;i<pages.length;i++){
    const {cv,w,h}=pages[i], n=3+i*3, W=w.toFixed(2), H=h.toFixed(2), draw=`q ${W} 0 0 ${H} 0 0 cm /I Do Q`;
    const blob=await new Promise(r=>cv.toBlob(r,"image/jpeg",0.88)); if(!blob) throw new Error("the page image could not be made");
    const jpg=new Uint8Array(await blob.arrayBuffer());
    obj(n,`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</I ${n+2} 0 R>>>>/Contents ${n+1} 0 R>>`);
    obj(n+1,`<</Length ${draw.length}>>\nstream\n${draw}\nendstream`);
    off[n+2]=pos;
    put(`${n+2} 0 obj\n<</Type/XObject/Subtype/Image/Width ${cv.width}/Height ${cv.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>\nstream\n`);
    put(jpg); put("\nendstream\nendobj\n"); cv.width=cv.height=0;
  }
  const x=pos, N=3+pages.length*3;
  put(`xref\n0 ${N}\n0000000000 65535 f \n${off.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")}trailer\n<</Size ${N}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`);
  return new Blob(parts,{type:"application/pdf"});
}
async function fpSavePdf(){
  if(!FP.pdf){fpMsg("Open a PDF floor plan first."); return;}
  if(FP.busy) return;
  const list=FP.rooms.filter(R=>R.on||R.done), dn=list.filter(R=>R.done).length;
  if(!dn){fpMsg("Tick Done on at least one room first, then save the marked plan."); return;}
  FP.busy=true; $("fpPdf").disabled=true; fpMsg("Making the marked plan…");
  try{
    const pages=[];
    for(const n of [...new Set(list.map(R=>R.page))].sort((a,b)=>a-b)) pages.push(await fpPlanPage(n,list));
    pages.push(...fpListPages(list));
    const blob=await fpPdfBlob(pages), name=`${(FP.file||"Floor plan").replace(/[\\/:*?"<>|]+/g,"")} - marked rooms.pdf`;
    const tail=`: ${dn} of ${list.length} rooms done.`;
    if(Host.api&&Host.api.save_pdf){
      const url=await new Promise((ok,no)=>{const r=new FileReader(); r.onload=()=>ok(r.result); r.onerror=()=>no(r.error); r.readAsDataURL(blob);});
      const r=await Host.api.save_pdf(url,name);
      fpMsg(!r?"":r.error?r.error:`Saved ${r.path}${tail}`);
    }else{
      const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),10000);
      fpMsg(`Downloaded ${name}${tail}`);
    }
  }catch(e){fpMsg("Saving the PDF failed: "+(e.message||e));}
  finally{FP.busy=false; $("fpPdf").disabled=false;}
}
/* Minimal ZIP writer (stored, no compression) for the browser version. */
function fpZip(files){
  const enc=new TextEncoder(), T=fpZip.t||(fpZip.t=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++) n=n&1?0xEDB88320^(n>>>1):n>>>1; return n>>>0;}));
  const crc=b=>{let c=~0; for(let i=0;i<b.length;i++) c=T[(c^b[i])&255]^(c>>>8); return ~c>>>0;};
  const now=new Date(), tm=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1), dt=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  const parts=[], cd=[]; let off=0;
  files.forEach(f=>{
    const nm=enc.encode(f.name), data=enc.encode(f.text), c=crc(data), h=new DataView(new ArrayBuffer(30)), e=new DataView(new ArrayBuffer(46));
    [[0,0x04034b50,4],[4,20,2],[6,0x0800,2],[8,0,2],[10,tm,2],[12,dt,2],[14,c,4],[18,data.length,4],[22,data.length,4],[26,nm.length,2],[28,0,2]]
      .forEach(([o,v,s])=>s===4?h.setUint32(o,v,true):h.setUint16(o,v,true));
    [[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x0800,2],[10,0,2],[12,tm,2],[14,dt,2],[16,c,4],[20,data.length,4],[24,data.length,4],[28,nm.length,2],
     [30,0,2],[32,0,2],[34,0,2],[36,0,2],[38,0,4],[42,off,4]].forEach(([o,v,s])=>s===4?e.setUint32(o,v,true):e.setUint16(o,v,true));
    parts.push(h,nm,data); cd.push(e,nm); off+=30+nm.length+data.length;
  });
  const size=cd.reduce((s,p)=>s+p.byteLength,0), end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true); end.setUint16(8,files.length,true); end.setUint16(10,files.length,true); end.setUint32(12,size,true); end.setUint32(16,off,true);
  return new Blob([...parts,...cd,end],{type:"application/zip"});
}

/* ---------- wiring ---------- */
function fpOpenDialog(){
  const c=fpCfg();
  $("fpVendor").innerHTML=VENDORS.map(v=>`<option${v===c.vendor?" selected":""}>${v}</option>`).join("");
  $("fpType").value=c.type; $("fpKw").value=c.kw; $("fpCeil").value=c.ceil; $("fpInk").value=c.ink;
  $("fpDlg").showModal();
  if(FP.W) fpZoom(FP.zoom);
  fpScaleUi(); fpTable(); fpDraw();
}
(function fpWire(){
  $("floorPlan").addEventListener("click",fpOpenDialog);
  $("fpClose").addEventListener("click",()=>$("fpDlg").close());
  $("fpFile").addEventListener("change",e=>{const f=e.target.files[0]; e.target.value=""; fpOpenFile(f);});
  $("fpPage").addEventListener("change",e=>fpShowPage(+e.target.value,!FP.rooms.some(R=>R.page===+e.target.value)));
  $("fpDetect").addEventListener("click",()=>{if(FP.pdf) fpDetect();});
  const pref=(id,k,after)=>$(id).addEventListener("change",e=>{fpCfg()[k]=e.target.value; save(); if(after) after();});
  pref("fpVendor","vendor",()=>{FP.rooms.forEach(R=>{R.devAuto=true;}); fpRefresh();});
  pref("fpType","type",()=>{FP.rooms.forEach(R=>{R.devAuto=true;}); fpRefresh();});
  pref("fpKw","kw",()=>{if(FP.pdf) fpDetect();});
  pref("fpCeil","ceil");
  pref("fpInk","ink",()=>{if(FP.pdf){fpBuildMask(); fpDetect();}});
  $("fpRatio").addEventListener("change",e=>{
    const n=parseFloat(e.target.value); if(!(n>0)||!FP.pdf) return;
    fpSetScale(n*0.0254/72/FP.k,`1:${n} (typed)`,"ratio"); fpMsg(`Scale set to 1:${n}.`);
  });
  $("fpMeasure").addEventListener("click",()=>fpSetMode(FP.mode==="measure"?"":"measure"));
  const setDist=()=>{
    const m=parseFloat($("fpDist").value), [a,b]=FP.pts; if(!(m>0)||!b) return;
    fpSetScale(m/Math.hypot(b[0]-a[0],b[1]-a[1]),`a measurement (${m} m)`,"measured");
    fpSetMode(""); fpMsg(`Scale set from your measurement: ${m} m.`);
  };
  $("fpDistOk").addEventListener("click",setDist);
  $("fpDist").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault(); setDist();}});
  $("fpMode").addEventListener("click",e=>{const b=e.target.closest("button"); if(b) fpSetMode(b.dataset.m);});
  $("fpZoomIn").addEventListener("click",()=>fpZoom(FP.zoom*1.25));
  $("fpZoomOut").addEventListener("click",()=>fpZoom(FP.zoom/1.25));
  $("fpZoomFit").addEventListener("click",()=>fpZoom(1));
  $("fpView").addEventListener("wheel",e=>{if(!e.ctrlKey||!FP.W) return; e.preventDefault(); fpZoom(FP.zoom*(e.deltaY<0?1.15:1/1.15));},{passive:false});
  const st=$("fpStage");
  st.addEventListener("mousedown",fpDown); st.addEventListener("mousemove",fpMove); st.addEventListener("mouseup",fpUp);
  $("fpTbl").addEventListener("change",fpRowEvent); $("fpTbl").addEventListener("click",fpRowEvent);
  $("fpGo").addEventListener("click",fpGenerate); $("fpPdf").addEventListener("click",fpSavePdf);
  $("fpDlg").addEventListener("keydown",e=>{if(e.key==="Escape"&&FP.mode){e.preventDefault(); fpSetMode("");}});
  window.addEventListener("resize",()=>{if($("fpDlg").open&&FP.W) fpZoom(FP.zoom);});
})();
