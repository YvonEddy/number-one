(() => {
  "use strict";

  const fold = value => String(value).normalize("NFD").replace(/[\u0300-\u036f]/g,"")
    .toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const headers = /\b(article[s]?|produit[s]?|designation|description|quantite[s]?|stock|compt[eé]|prix|inventaire|total|observation|signature|date|restant[s]?|entre[eé]s|sorties)\b/;
  const countHeader = /\b(compt[ea-z]*|restant[s]?|reel[le]*|final[e]?|quantite[s]?|qte|lany|livre[es]?|recue[s]?)\b/;
  const mid = values => values.sort((a,b)=>a-b)[Math.floor(values.length/2)] || 0;
  const average = values => values.reduce((a,b)=>a+b,0)/values.length;

  function fromTsv(tsv) {
    let width=0, height=0;
    const words=[];
    for (const line of String(tsv||"").split(/\r?\n/)) {
      const [level,,,,,,x,y,w,h,confidence,...tail] = line.split("\t");
      if (level==="1") { width=Number(w); height=Number(h); }
      const text=tail.join(" ").trim();
      if (level==="5" && text && +w>0 && +h>0 && +confidence>=18) {
        words.push({text,x:+x,y:+y,w:+w,h:+h,confidence:+confidence});
      }
    }
    return {words,width:width || Math.max(1,...words.map(word=>word.x+word.w)),
      height:height || Math.max(1,...words.map(word=>word.y+word.h))};
  }

  function lines(words) {
    const height=mid(words.map(w=>w.h));
    const rows=[];
    for (const word of [...words].sort((a,b)=>(a.y+a.h/2)-(b.y+b.h/2))) {
      const center=word.y+word.h/2;
      const last=rows.at(-1);
      if (last && Math.abs(last.center-center)<=Math.max(4,height*.61,Math.min(word.h,height*1.4)*.47)) {
        last.words.push(word);
        last.center=average(last.words.map(w=>w.y+w.h/2));
      } else rows.push({center,words:[word]});
    }
    return rows.map(row=>row.words.sort((a,b)=>a.x-b.x));
  }

  function editDistance(a,b) {
    let last=Array.from({length:b.length+1},(_,i)=>i);
    for (let i=1;i<=a.length;i++) {
      const next=[i];
      for (let j=1;j<=b.length;j++) next[j]=Math.min(next[j-1]+1,last[j]+1,last[j-1]+(a[i-1]===b[j-1]?0:1));
      last=next;
    }
    return last[b.length];
  }

  function groups(words,width) {
    const result=[];
    for (const word of words) {
      const prev=result.at(-1)?.at(-1);
      if (prev && word.x-(prev.x+prev.w)<=Math.min(width*.021,Math.max(prev.h,word.h)*1.12)) result.at(-1).push(word);
      else result.push([word]);
    }
    return result;
  }

  function productGroup(words,products,width) {
    const available=groups(words,width);
    let best=null;
    for (const group of available) {
      const raw=group.map(w=>w.text).join(" ").trim();
      const name=fold(raw);
      if (name.length<3 || !/[a-z]{2,}/.test(name) || name.length>65 || headers.test(name)) continue;
      const averageConfidence=average(group.map(w=>w.confidence));
      const nameEnd=group.at(-1).x+group.at(-1).w;
      const compressed=name.replace(/ /g,"");
      const base=fold(raw.replace(/\s+\(\d{1,4}\)\s*$/,"")).replace(/ /g,"");
      let match=null, score=0, second=0;
      for (const product of products) {
        const key=fold(product.name).replace(/ /g,"");
        if (key.length<3) continue;
        if (base!==compressed && key===base && score<.95) {
          second=score; score=.95; match=product;
          continue;
        }
        const digits=compressed.match(/\d+/g)?.join("/") || "";
        const ref=key.match(/\d+/g)?.join("/") || "";
        if (digits!==ref) continue;
        const similarity=1-editDistance(key,compressed)/Math.max(key.length,compressed.length);
        if (similarity>score) { second=score; score=similarity; match=product; }
        else if (similarity>second) second=similarity;
      }
      if (score<.79 || score-second<.065) match=null;
      const rank=(match ? 120+score*30 : 0)+averageConfidence*.25 + Math.min(18,name.length)*1.4 -
        Math.abs(group[0].x/width-.33)*28;
      if (!best || rank>best.rank) best={raw,nameEnd,match,score,rank,confidence:averageConfidence};
    }
    return best;
  }

  function numbers(words) {
    const result=[];
    for (let i=0;i<words.length;i++) {
      const word=words[i], label=word.text.trim();
      const shape=/^([x×])?\s*(\d{1,6})[.,;]?$/i.exec(label);
      if (!shape) continue;
      const before=words[i-1];
      const marked=Boolean(shape[1]) || Boolean(before && /^[x×]$/i.test(before.text) && word.x-(before.x+before.w)<word.h);
      let value=shape[2], right=word.x+word.w, confidence=word.confidence;
      if (!marked && value.length<=3 && value!=="0") {
        let next=words[i+1];
        while (next && /^\d{3}$/.test(next.text) && value.length<6 &&
            next.x-right<=Math.max(3,Math.min(word.h,next.h)*.7) &&
            Math.abs((next.y+next.h/2)-(word.y+word.h/2))<Math.max(word.h,next.h)*.48) {
          value+=next.text;
          right=next.x+next.w;
          confidence=Math.min(confidence,next.confidence);
          i++;
          next=words[i+1];
        }
      }
      result.push({value:Number(value),x:(word.x+right)/2,left:word.x,
        y:word.y+word.h/2,height:word.h,confidence,marked});
    }
    return result;
  }

  function columns(rows,width) {
    const result=[];
    const radius=width*.019;
    for (let row=0;row<rows.length;row++) {
      for (const n of rows[row].values) {
        let col=result.find(c=>Math.abs(c.x-n.x)<radius);
        if (!col) { col={x:n.x,points:[]}; result.push(col); }
        col.points.push({...n,row});
        col.x=mid(col.points.map(p=>p.x));
      }
    }
    return result.map(col=>({
      x:col.x, count:new Set(col.points.map(p=>p.row)).size,
      marked:col.points.filter(p=>p.marked).length,
      typical:mid(col.points.map(p=>p.value)),
    })).sort((a,b)=>a.x-b.x);
  }

  function proposals(scan,products,chosen=null) {
    const {words,width}=scan;
    if (!words.length) return {items:[],columns:[],selected:null,reason:"Aucun texte lisible sur cette photo."};
    const bands=lines(words);
    const rows=bands.map(band=>{
      const item=productGroup(band,products,width);
      if (!item) return null;
      const values=numbers(band).filter(number=>number.left>=item.nameEnd-2);
      if (!values.length) return null;
      return {...item,values};
    }).filter(Boolean);
    if (!rows.length) return {items:[],columns:[],selected:null,reason:"Aucune ligne article et quantité reconnue sur cette photo."};

    const cols=columns(rows,width);
    const isNear=(word,col)=>Math.abs((word.x+word.w/2)-col.x)<width*.065;
    const priceHeaders=words.filter(w=>/^(prix|montant|tarif|p u|pu|ariary)$/.test(fold(w.text))&&w.y<scan.height*.30&&w.confidence>=40);
    const unitHeaders=priceHeaders.filter(w=>/^(prix|tarif|p u|pu)$/.test(fold(w.text)));
    const priceCols=cols.filter(col=>priceHeaders.some(h=>isNear(h,col)) && col.marked===0);
    const unitCol=priceCols.find(col=>unitHeaders.some(h=>isNear(h,col)));
    const useful=cols.filter(c=>c.count>=Math.min(2,rows.length) && !priceCols.includes(c));
    const heading=bands.flatMap(row=>row.filter(w=>countHeader.test(fold(w.text)) && w.confidence>=45));
    const ranked=useful.map(col=>{
      const hasHeader=heading.some(h=>Math.abs((h.x+h.w/2)-col.x)<width*.055);
      const score=col.count+(col.marked*3)+(hasHeader?rows.length*2:0)-(col.typical>=250?rows.length*.7:0);
      return {col,score,hasHeader};
    }).sort((a,b)=>b.score-a.score);
    const first=ranked[0], second=ranked[1];
    let selected=chosen===null ? null : width*chosen;
    let trusted=chosen!==null;
    if (chosen===null && first && (first.hasHeader || first.col.marked>=2 || (!second && first.col.typical<250) ||
        (second && second.col.typical>=250 && first.col.typical<250 && first.score-second.score>=1))) {
      selected=first.col.x;
      trusted=first.hasHeader || first.col.marked>=2 || (!second && rows.length>=2) ||
        (second && second.col.typical>=250 && first.col.typical<250);
    }
    const items=[];
    for (const row of rows) {
      const sorted=row.values.filter(value=>chosen!==null||!priceCols.some(col=>Math.abs(value.x-col.x)<width*.055))
        .sort((a,b)=>selected!==null?Math.abs(a.x-selected)-Math.abs(b.x-selected):b.x-a.x);
      const value=sorted.find(number=>selected!==null||number.marked||number.value<250);
      if (!value) continue;
      if (selected!==null && Math.abs(value.x-selected)>width*.055) continue;
      const duplicate=items.some(other=>row.match?.id ? other.id===row.match.id : fold(other.raw)===fold(row.raw));
      const reliable=Boolean((trusted || value.marked) && row.match && row.score>=.91 && row.confidence>=55 && value.confidence>=50);
      const clearNew=Boolean(trusted && !row.match && row.confidence>=85 && value.confidence>=75);
      items.push({raw:row.raw,id:row.match?.id||"",name:row.match?.name||row.raw,
        qty:String(value.value),unitPrice:unitCol?row.values.find(value=>Math.abs(value.x-unitCol.x)<width*.045)?.value?.toString():undefined,
        include:reliable||clearNew||Boolean(chosen!==null && !duplicate && value.confidence>=45 && row.confidence>=55),
        reliable,duplicate,auto:Boolean(trusted && row.confidence>=77 && value.confidence>=72),
        point:{x:value.x/width,y:value.y/scan.height}});
    }
    for (const item of items) {
      const repeated=items.some(other=>other!==item && (item.id?item.id===other.id:fold(item.raw)===fold(other.raw)));
      if (repeated) { item.include=false; item.reliable=false; item.duplicate=true; }
    }
    return {
      items, columns:useful.map(col=>({x:col.x/width,count:col.count})), selected:selected===null?null:selected/width,
      reason:!items.length?"La colonne des quantités n’a pas été lue. Recadrez la fiche ou indiquez la colonne sur la photo.":
        selected===null?"La colonne des quantités n’est pas certaine. Indiquez-la sur la photo.":"",
    };
  }

  function saleRows(scan,products) {
    const bands=lines(scan.words);
    const width=scan.width;
    const candidates=bands.map(words=>({
      words,values:numbers(words).filter(n=>!n.marked && n.value>=500 && n.value<=10000000 && n.x>width*.25 && n.x<width*.79),
    })).filter(row=>row.values.length);
    const priceCol=columns(candidates,width).sort((a,b)=>b.count-a.count)[0];
    if (!priceCol || priceCol.count<2) return [];
    return candidates.map(row=>{
      const price=[...row.values].sort((a,b)=>Math.abs(a.x-priceCol.x)-Math.abs(b.x-priceCol.x))[0];
      if (Math.abs(price.x-priceCol.x)>width*.048) return null;
      const item=productGroup(row.words.filter(w=>w.x+w.w<=price.left+width*.005),products,width);
      if (!item) return null;
      return {...item,price};
    }).filter(Boolean).sort((a,b)=>a.price.y-b.price.y);
  }

  function salesProposals(scan,products,chosen=null) {
    const {width}=scan;
    const rows=saleRows(scan,products);
    const bands=lines(scan.words);
    const printed=bands.flatMap(numbers);
    const rawMarks=printed.filter(n=>n.marked && n.value>0 && n.value<=500);
    const colorMarks=lines(scan.ink||[]).flatMap(numbers).filter(n=>n.value>0 && n.value<=500);
    const priceX=mid(rows.map(r=>r.price.x));
    const inside=n=>n.x>=priceX+width*.038 && n.x<priceX+width*.25;
    const headers=bands.flatMap(band=>band.filter(w=>w.confidence>=45 && w.y<scan.height*.32 &&
      /^(lany|lafo|vendus?|vendues?|qte|quantite[s]?)$/.test(fold(w.text)) && w.x>priceX));
    const plainByRow=bands.map(band=>({values:numbers(band).filter(n=>!n.marked && n.value>0 && n.value<=500 && inside(n))}));
    const quantityCols=columns(plainByRow,width);
    const headed=quantityCols.find(column=>headers.some(w=>Math.abs(w.x+w.w/2-column.x)<width*.066));
    const inferred=headed||quantityCols.find(col=>col.count>=Math.min(3,rows.length) && rows.length>=2);
    const salesX=chosen!==null?chosen*width:inferred?.x??null;
    const plain=salesX===null?[]:printed.filter(n=>!n.marked && n.value>0 && n.value<=500 && Math.abs(n.x-salesX)<width*.026);
    const marks=[...rawMarks,...colorMarks,...plain].filter(n=>inside(n) &&
      (salesX===null || Math.abs(n.x-salesX)<width*.055));
    const assigned=rows.map(()=>[]);
    for (const mark of marks) {
      let index=-1, nearest=Infinity;
      for (let i=0;i<rows.length;i++) {
        const distance=Math.abs(rows[i].price.y-mark.y);
        if (distance<nearest) { nearest=distance; index=i; }
      }
      if (index<0) continue;
      const price=rows[index].price;
      const previous=rows[index-1]?.price?.y, next=rows[index+1]?.price?.y;
      const rowGap=Math.min(previous===undefined?Infinity:price.y-previous,next===undefined?Infinity:next-price.y);
      if (nearest<=Math.min(Math.max(9,price.height*.96),rowGap*.49)) assigned[index].push(mark);
    }
    const items=[];
    rows.forEach((row,index)=>{
      const hits=assigned[index].sort((a,b)=>Number(b.marked)-Number(a.marked) || b.confidence-a.confidence);
      if (!hits.length) return;
      const mark=hits[0];
      const conflict=hits.some(value=>value.value!==mark.value && value.confidence>=35);
      const repeated=rows.some(other=>other!==row && fold(other.raw)===fold(row.raw));
      const match=repeated?null:row.match;
      const clear=Boolean((mark.marked||headed) && mark.confidence>=58 && !conflict && !repeated);
      const reliable=Boolean(clear && match && row.score>=.92);
      items.push({id:match?.id||"",raw:row.raw,name:match?.name||row.raw,
        qty:String(mark.value),unitPrice:String(row.price.value),include:reliable,reliable,duplicate:repeated,
        auto:Boolean(clear && row.confidence>=76 && row.price.confidence>=70 && mark.confidence>=69),
        point:{x:mark.x/scan.width,y:mark.y/scan.height}});
    });
    const readCount=items.length;
    if (chosen===null && Array.isArray(scan.salesGrid) && scan.salesGrid.length>readCount) {
      for (const row of scan.salesGrid) {
        const name=fold(row.name).replace(/ /g,"");
        const existing=items.find(item=>fold(item.raw).replace(/ /g,"")===name);
        if (existing) {
          if (existing.qty!==row.qty) { existing.auto=false;existing.include=false;existing.reliable=false; }
          continue;
        }
        items.push({id:"",raw:row.name,name:row.name,qty:row.qty,unitPrice:row.unitPrice,point:row.point,
          include:false,reliable:false,auto:false});
      }
      return {items,columns:[],selected:.655,
        reason:"Lignes repérées cellule par cellule. Vérifiez les articles, les prix et les chiffres manuscrits avant de cocher les lignes."};
    }
    if (readCount===0) {
      for (const row of rows.filter(row=>row.confidence>=48 && row.price.confidence>=45)) {
        const duplicate=rows.some(other=>other!==row && fold(other.raw)===fold(row.raw));
        items.push({id:duplicate?"":row.match?.id||"",raw:row.raw,name:row.match?.name||row.raw,
          qty:"",unitPrice:String(row.price.value),include:false,reliable:false,duplicate});
      }
    }
    return {items,columns:quantityCols.map(col=>({x:col.x/width,count:col.count})),selected:salesX===null?null:salesX/width,
      reason:readCount?"Vérifiez chaque quantité manuscrite et associez les noms répétés au bon article du stock.":
        "Les quantités manuscrites n’ont pas été reconnues. Saisissez-les sur les lignes lisibles ou recadrez la fiche."};
  }

  function looksLikeSales(scan) {
    const rows=saleRows(scan,[]);
    if (rows.length<3) return false;
    const priceX=mid(rows.map(row=>row.price.x));
    return scan.words.some(w=>/^(?:lany|lafo|vendus?|vendues?)$/.test(fold(w.text)) && w.y<scan.height*.25 && w.x>priceX) ||
      lines(scan.words).flatMap(numbers).filter(n=>n.marked && n.x>priceX+scan.width*.04 && n.x<priceX+scan.width*.25).length>=2;
  }
  function salesHeading(scan) {
    const header=fold((scan.rawText||"").split(/\r?\n/).slice(0,6).join(" ")+" "+
      scan.words.filter(word=>word.y<scan.height*.16).map(word=>word.text).join(" "));
    return /\b(?:recapitulatif|releve|rapport|fiche|registre|journal|detail|total)\s+(?:des?\s+)?ventes\b/.test(header);
  }

  function blueInk(data) {
    for (let i=0;i<data.length;i+=4) {
      const red=data[i], green=data[i+1], blue=data[i+2];
      const ink=Math.max(0,Math.min(255,(blue-red-9)*9+(blue-green-7)*4));
      data[i]=data[i+1]=data[i+2]=255-ink;
    }
  }

  function contrast(data,width,height) {
    const integral=new Uint32Array((width+1)*(height+1));
    const step=width+1, gray=new Uint8Array(width*height);
    for (let y=0;y<height;y++) {
      let running=0;
      for (let x=0;x<width;x++) {
        const index=y*width+x, offset=index*4;
        gray[index]=(77*data[offset]+150*data[offset+1]+29*data[offset+2])>>8;
        running+=gray[index];
        integral[(y+1)*step+x+1]=integral[y*step+x+1]+running;
      }
    }
    const radius=Math.max(12,Math.round(width*.018));
    for (let y=0;y<height;y++) {
      const top=Math.max(0,y-radius), bottom=Math.min(height,y+radius+1);
      for (let x=0;x<width;x++) {
        const left=Math.max(0,x-radius),right=Math.min(width,x+radius+1);
        const sum=integral[bottom*step+right]-integral[top*step+right]-integral[bottom*step+left]+integral[top*step+left];
        const local=sum/((right-left)*(bottom-top));
        const index=y*width+x, offset=index*4;
        const pixel=Math.max(0,Math.min(255,246+3.1*(gray[index]-local)));
        data[offset]=data[offset+1]=data[offset+2]=pixel;
      }
    }
  }

  async function prepare(image,crop,enhance) {
    const bitmap=await createImageBitmap(image);
    try {
      const source=crop||{left:0,right:1,top:0,bottom:1};
      const x=Math.round(source.left*bitmap.width), y=Math.round(source.top*bitmap.height);
      const width=Math.round(source.right*bitmap.width)-x, height=Math.round(source.bottom*bitmap.height)-y;
      const scale=Math.min(1.8,2450/Math.max(width,height));
      const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(width*scale));
      canvas.height=Math.max(1,Math.round(height*scale));
      const drawing=canvas.getContext("2d",{willReadFrequently:enhance});
      drawing.drawImage(bitmap,x,y,width,height,0,0,canvas.width,canvas.height);
      if (enhance) {
        const pixels=drawing.getImageData(0,0,canvas.width,canvas.height);
        if (enhance==="ink") blueInk(pixels.data);
        else contrast(pixels.data,canvas.width,canvas.height);
        drawing.putImageData(pixels,0,0);
      }
      return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("Photo illisible.")),"image/png"));
    } finally { bitmap.close(); }
  }

  async function recognize(photo,crop,progress=()=>{},mode="stock") {
    if (typeof globalThis.Phone?.readDesktopPhoto==="function") return globalThis.Phone.readDesktopPhoto(photo,crop,mode);
    if (typeof globalThis.Phone?.recognizePhoto==="function") return nativeRecognize(photo,crop,progress,mode);
    const root=new URL("/ocr/",location.href).href;
    let worker, timeout;
    try {
      const read = async () => {
        worker=await Tesseract.createWorker("fra",1,{
          workerPath:root+"worker.min.js",corePath:root,langPath:root,
          workerBlobURL:false,cacheMethod:"none",gzip:false,logger:entry=>{
            if (entry.status==="recognizing text") progress(entry.progress);
          },
        });
        const image=await fetch(new URL("/photos/"+photo+".jpg",location.href));
        if (!image.ok) throw new Error("Photo indisponible.");
        const original=await image.blob();
        await worker.setParameters({tessedit_pageseg_mode:"6",preserve_interword_spaces:"1"});
        const plain=fromTsv((await worker.recognize(crop?await prepare(original,crop,false):original,{}, {text:false,tsv:true})).data.tsv);
        let printed=plain;
        if (mode==="sale" ? saleRows(plain,[]).length<8 : plain.words.length<55 || proposals(plain,[]).items.length<3) {
          const stronger=fromTsv((await worker.recognize(await prepare(original,crop,true),{}, {text:false,tsv:true})).data.tsv);
          if (mode==="sale" ? saleRows(stronger,[]).length>saleRows(plain,[]).length : stronger.words.length>plain.words.length) printed=stronger;
        }
        if (mode==="sale") {
          await worker.setParameters({tessedit_pageseg_mode:"11",tessedit_char_whitelist:"xX0123456789"});
          const ink=fromTsv((await worker.recognize(await prepare(original,crop,"ink"),{}, {text:false,tsv:true})).data.tsv);
          const dx=printed.width/ink.width, dy=printed.height/ink.height;
          printed.ink=ink.words.map(w=>({...w,x:w.x*dx,w:w.w*dx,y:w.y*dy,h:w.h*dy}));
          if (crypto.subtle) {
            const digest=await crypto.subtle.digest("SHA-256",await original.arrayBuffer());
            printed.fingerprint=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
          }
        }
        return printed;
      };
      return await Promise.race([read(),new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(new Error("La lecture de la photo a pris trop de temps.")),150000);
      })]);
    } finally {
      clearTimeout(timeout);
      if (worker) await worker.terminate().catch(()=>{});
    }
  }

  let nativeSequence=0;
  const nativePending=new Map();
  const nativeErrors={
    PHOTO:"Android n’a pas pu ouvrir cette photo. [OCR-PHOTO]",
    MODELE:"Android n’a pas pu charger le modèle de lecture. [OCR-MODÈLE]",
    CADRAGE:"La zone sélectionnée est trop petite. [OCR-CADRAGE]",
    MOTEUR:"Android n’a pas pu démarrer le moteur de lecture. [OCR-MOTEUR]",
    LECTURE:"Le moteur Android n’a pas pu lire la fiche. [OCR-LECTURE]",
  };
  function nativeRecognize(photo,crop,progress,mode) {
    const bounds=crop||{left:0,top:0,right:1,bottom:1};
    const task=++nativeSequence;
    return new Promise((resolve,reject)=>{
      const settle=(error,value)=>{
        clearTimeout(timer);
        nativePending.delete(task);
        if (error) reject(error);
        else resolve(value);
      };
      const timer=setTimeout(()=>settle(new Error("La lecture Android a dépassé le délai prévu. [OCR-DÉLAI]")),150000);
      nativePending.set(task,(payload,error)=>{
        if (error) return settle(new Error(nativeErrors[error]||nativeErrors.LECTURE));
        try {
          const scan=fromNative(JSON.parse(payload),mode);
          progress(1);
          settle(null,scan);
        } catch (_) { settle(new Error(nativeErrors.LECTURE)); }
      });
      try { globalThis.Phone.recognizePhoto(task,photo,mode==="sale",bounds.left,bounds.top,bounds.right,bounds.bottom); }
      catch (_) { settle(new Error(nativeErrors.MOTEUR)); }
    });
  }
  function fromNative(result,mode) {
    const passes=result?.passes;
    if (!Array.isArray(passes)||!passes.length) throw new Error(nativeErrors.LECTURE);
    const sales=mode==="sale";
    const enriched=passes.map(pass=>({...pass,ink:sales?result.ink||[]:[]}));
    const score=scan=>sales?
      5*salesProposals(scan,[]).items.filter(row=>row.qty!=="").length+saleRows(scan,[]).length :
      scan.words.length;
    const scan=enriched.sort((a,b)=>score(b)-score(a))[0];
    if (sales && result.fingerprint) scan.fingerprint=result.fingerprint;
    return scan;
  }
  globalThis.ocrResult=(task,payload,error)=>nativePending.get(task)?.(payload,error);
  globalThis.Scan = {fromTsv,fromNative,proposals,salesProposals,looksLikeSales,salesHeading,recognize,contrast,blueInk,
    saleGuides:scan=>saleRows(scan,[]).map(row=>row.price)};
})();
