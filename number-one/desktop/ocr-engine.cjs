const path=require("node:path");
const {createHash}=require("node:crypto");
const {readFile}=require("node:fs/promises");
const sharp=require("sharp");
const {createWorker}=require("tesseract.js");
const {rectify}=require("./ocr-table.cjs");
require("./assets/ocr.js");

const background={r:255,g:255,b:255,alpha:1};
const {Scan}=globalThis;
let queue=Promise.resolve();

async function read(worker,image,layout,whitelist="") {
  await worker.setParameters({tessedit_pageseg_mode:layout,preserve_interword_spaces:"1",tessedit_char_whitelist:whitelist});
  const data=(await worker.recognize(image,{},{text:true,tsv:true})).data;
  return {...Scan.fromTsv(data.tsv),rawText:data.text.slice(0,12000)};
}

async function normalizedImage(original,crop) {
  const upright=await sharp(original).rotate().resize({width:2700,height:2700,fit:"inside"}).png().toBuffer();
  if (!crop) return upright;
  const {width,height}=await sharp(upright).metadata();
  const left=Math.floor(width*crop.left),top=Math.floor(height*crop.top);
  return sharp(upright).extract({left,top,width:Math.ceil(width*crop.right)-left,height:Math.ceil(height*crop.bottom)-top})
    .resize({width:2700,height:2700,fit:"inside"}).png().toBuffer();
}

async function readQuantityCells(worker,inkImage,scan) {
  const guides=Scan.saleGuides(scan);
  if (guides.length<3||guides.length>85) return [];
  const cellWidth=260, cellHeight=80;
  const cells=await Promise.all(guides.map(async(guide,index)=>{
    const next=guides[index+1],previous=guides[index-1];
    const gap=Math.min(next?next.y-guide.y:Infinity,previous?guide.y-previous.y:Infinity);
    const radius=Math.max(6,Math.min(gap*.47,guide.height*.95));
    const left=Math.max(0,Math.floor(guide.x+scan.width*.04));
    const right=Math.min(scan.width,Math.ceil(guide.x+scan.width*.20));
    const top=Math.max(0,Math.floor(guide.y-radius));
    const bottom=Math.min(scan.height,Math.ceil(guide.y+radius));
    if (right<=left||bottom<=top) return null;
    const input=await sharp(inkImage).extract({left,top,width:right-left,height:bottom-top})
      .resize(cellWidth,cellHeight-18,{fit:"contain",background}).png().toBuffer();
    return {input,left:0,top:index*cellHeight};
  }));
  const image=await sharp({create:{width:cellWidth,height:cellHeight*guides.length,channels:3,background}})
    .composite(cells.filter(Boolean)).png().toBuffer();
  const reading=await read(worker,image,"6","xX0123456789");
  return reading.words.flatMap(word=>{
    const index=Math.floor((word.y+word.h*.5)/cellHeight), guide=guides[index];
    const values=word.text.match(/^x?([0-9]{1,3})$/i);
    if (!guide||!values||word.confidence<35||Number(values[1])===0||Number(values[1])>500) return [];
    return [{text:word.text,x:guide.x+scan.width*.095,y:guide.y-guide.height*.3,w:word.w*.35,h:guide.height*.6,
      confidence:Math.min(word.confidence,63)}];
  });
}

async function tableRows(image) {
  const {data,info}=await sharp(image).greyscale().raw().toBuffer({resolveWithObject:true});
  const {width,height}=info;
  const projection=new Float64Array(height), strength=new Float64Array(height);
  for (let y=0;y<height;y++) {
    for (let x=Math.floor(width*.79);x<width*.91;x+=3) projection[y]+=255-data[y*width+x];
  }
  for (let y=10;y<height-10;y++) strength[y]=Math.max(0,projection[y]-(projection[y-9]+projection[y+9]+projection[y-6]+projection[y+6])*.25);
  let spacing=0, max=0;
  for (let gap=Math.round(height*.014);gap<height*.033;gap++) {
    let score=0;
    for (let y=Math.round(height*.19);y<height*.94-gap;y++) score+=strength[y]*strength[y+gap];
    if (score>max) {spacing=gap;max=score;}
  }
  if (!spacing||max<height*900) return [];
  let anchor=0;
  for (let y=Math.round(height*.25);y<height*.89;y++) if (strength[y]>strength[anchor]) anchor=y;
  const levels=[anchor];
  let confirmed=1;
  for (const direction of [-1,1]) {
    let current=anchor,misses=0;
    while (true) {
      const expected=current+direction*spacing;
      if (expected<height*.025||expected>height*.985) break;
      let peak=expected;
      for (let y=Math.max(0,expected-9);y<Math.min(height,expected+10);y++) if (strength[y]>strength[peak]) peak=y;
      if (strength[peak]>strength[anchor]*.11) {confirmed++;misses=0;}
      else {peak=expected;misses++;}
      if (misses>4) break;
      levels.push(peak);current=peak;
    }
  }
  if (levels.length<9||levels.length>85||confirmed<levels.length*.48) return [];
  levels.sort((a,b)=>a-b);
  return levels.slice(1).map((bottom,index)=>({top:levels[index],bottom,width,height}));
}

async function gridColumn(worker,image,rows,left,right,whitelist="",ink=false) {
  const stride=78,width=420;
  const strips=await Promise.all(rows.map(async(row,index)=>{
    const x=Math.floor(row.width*left),y=Math.floor(row.top+(ink?0:6));
    const cell=await sharp(image).extract({left:x,top:y,width:Math.floor(row.width*right)-x,
      height:Math.max(2,row.bottom-y-(ink?0:8))}).greyscale().raw().toBuffer({resolveWithObject:true});
    const histogram=new Uint32Array(256);
    for (const value of cell.data) histogram[value]++;
    const quantile=p=>{
      let count=0;
      for (let i=0;i<256;i++) {count+=histogram[i];if(count>=cell.data.length*p)return i;}
      return 255;
    };
    const light=quantile(.66), dark=quantile(.05);
    const threshold=ink?184:Math.round(light-(light-dark)*.42);
    let pixels=0;
    for (let i=0;i<cell.data.length;i++) {
      if (cell.data[i]<threshold) {cell.data[i]=0;pixels++;}
      else cell.data[i]=255;
    }
    const input=await sharp(cell.data,{raw:cell.info}).resize(width-24,stride-16,{fit:"contain",background})
      .extend({left:12,right:12,top:8,bottom:8,background}).png().toBuffer();
    return {input,left:0,top:index*stride,pixels,area:cell.data.length};
  }));
  const assembled=await sharp({create:{width,height:stride*rows.length,channels:3,background}})
    .composite(strips.map(({input,left,top})=>({input,left,top}))).png().toBuffer();
  const scan=await read(worker,assembled,"11",whitelist);
  const results=rows.map((row,index)=>{
    const words=scan.words.filter(word=>Math.floor((word.y+word.h*.5)/stride)===index).sort((a,b)=>a.x-b.x);
    const hasInk=strips[index].pixels/strips[index].area>=.018;
    return {text:words.map(word=>word.text).join(" "),confidence:words.length?
      Math.min(...words.map(word=>word.confidence)):0,hasInk};
  });
  for (let i=0;i<strips.length;i++) {
    if (ink&&!results[i].hasInk || results[i].confidence>=52) continue;
    if (!ink&&strips[i].pixels/strips[i].area<.025) continue;
    const individual=await read(worker,strips[i].input,ink?"13":"7",whitelist);
    const text=individual.words.map(word=>word.text).join(" ").trim()||individual.rawText.replace(/\s+/g," ").trim();
    const confidence=individual.words.length?Math.min(...individual.words.map(word=>word.confidence)):0;
    if (text && (!results[i].text || confidence>results[i].confidence)) Object.assign(results[i],{text,confidence});
  }
  return results;
}

async function salesGrid(worker,image,enhanced,mask) {
  const rows=await tableRows(image);
  if (!rows.length) return [];
  const names=await gridColumn(worker,enhanced,rows,.214,.448);
  const prices=await gridColumn(worker,enhanced,rows,.469,.598,"0123456789");
  const marks=await gridColumn(worker,mask,rows,.622,.718,"xX0123456789",true);
  const digits=await gridColumn(worker,mask,rows,.653,.711,"0123456789",true);
  return rows.flatMap((row,index)=>{
    const name=names[index].text.replace(/^[\s|/._;=*—“”'‘’]+|[\s|/._;=*—“”'‘’]+$/g,"").trim();
    if (!/[A-Z]{2}/i.test(name) || /^(article|anarana|montant|prix|total)$/i.test(name)) return [];
    const price=prices[index].text.replace(/\s/g,"");
    const mark=marks[index].text.replace(/\s/g,"");
    const digit=digits[index].text.replace(/\s/g,"");
    const wider=/^[xX]?(\d{1,3})$/.exec(mark)?.[1];
    const narrower=/^\d{1,3}$/.test(digit)?digit:"";
    const qty=wider&&wider===narrower?wider:digits[index].confidence>=35?narrower:
      marks[index].confidence>=50&&/^x/i.test(mark)?wider:"";
    if (!marks[index].hasInk&&!digits[index].hasInk) return [];
    return [{name,qty:qty&&Number(qty)>0&&Number(qty)<=500?String(Number(qty)):"",
      unitPrice:/^\d{3,7}$/.test(price)&&Number(price)>=100?String(Number(price)):"",
      point:{x:.655,y:(row.top+row.bottom)*.5/row.height},
      nameConfidence:names[index].confidence,qtyConfidence:marks[index].confidence}];
  });
}

function quality(scan,mode) {
  const rows=mode==="sale"?Scan.salesProposals(scan,[]):Scan.proposals(scan,[]);
  const filled=rows.items.filter(item=>item.qty!=="").length;
  return mode==="sale"?Scan.saleGuides(scan).length*5+filled*10:filled*8+scan.words.length*.025;
}

async function recognize(file,crop,mode) {
  const original=await readFile(file);
  const image=await normalizedImage(original,crop);
  const worker=await createWorker("fra",1,{
    langPath:path.join(__dirname,"assets","ocr"),gzip:false,cacheMethod:"none",errorHandler:()=>{},
  });
  try {
    let table=null;
    if (!crop) { try { table=await rectify(image); } catch (_) {} }
    let best=await analyze(worker,table?.image||image,table?.transform,mode);
    const enough=mode==="sale"?(best.salesGrid?.length||0)>=5||Scan.saleGuides(best).length>=10 && Scan.salesProposals(best,[]).items.some(item=>item.qty!==""):
      Scan.proposals(best,[]).items.length>=5;
    if (table&&!enough) {
      const uncorrected=await analyze(worker,image,null,mode);
      if (quality(uncorrected,mode)>quality(best,mode)) best=uncorrected;
    }
    if (!best.words.length) throw Error("Le moteur Windows n’a repéré aucun texte lisible sur la photo. [OCR-TEXTE]");
    return {...best,fingerprint:createHash("sha256").update(original).digest("hex")};
  } finally {
    await worker.terminate();
  }
}

async function analyze(worker,image,transform,mode) {
  const normal=await read(worker,image,"6");
  const enhanced=await sharp(image).greyscale().normalise().sharpen().png().toBuffer();
  const contrast=await read(worker,enhanced,"11");
  const candidates=[normal,contrast];
  let grid=[];
  if (mode==="sale") {
    const raw=await sharp(image).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    Scan.blueInk(raw.data);
    const mask=await sharp(raw.data,{raw:raw.info}).png().toBuffer();
    const marks=await read(worker,mask,"11","xX0123456789");
    for (const candidate of candidates) candidate.ink=marks.words;
    const best=[...candidates].sort((a,b)=>quality(b,mode)-quality(a,mode))[0];
    const recovered=await readQuantityCells(worker,mask,best);
    best.ink=best.ink.concat(recovered.filter(word=>!best.ink.some(known=>
      Math.abs(known.y+known.h*.5-word.y-word.h*.5)<word.h&&Math.abs(known.x-word.x)<best.width*.12)));
    if (transform) grid=await salesGrid(worker,image,enhanced,mask);
  }
  const best=candidates.sort((a,b)=>quality(b,mode)-quality(a,mode))[0];
  return {...best,transform,salesGrid:grid};
}

module.exports=(file,crop,mode)=>{
  const task=queue.then(()=>recognize(file,crop,mode));
  queue=task.catch(()=>{});
  return task;
};
