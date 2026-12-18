const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const sharp=require("../ocr-tools/node_modules/sharp");
const {createWorker}=require("../ocr-tools/node_modules/tesseract.js");
require("./assets/ocr.js");
require("./assets/logic.js");
const fix=(txt,x,y,color="black")=>'<text x="'+x+'" y="'+y+'" fill="'+color+'" font-family="Arial" font-size="38">'+txt+'</text>';
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="700"><rect width="1400" height="700" fill="white"/>'+
  fix("Stock",90,100)+fix("Anarana",300,100)+fix("PU",680,100)+fix("LANY",920,100)+fix("Montant",1100,100)+
  fix("10",90,220)+fix("Riz blanc",300,220)+fix("2500",680,220)+fix("X7",920,220,"#193a9b")+fix("17500",1100,220)+
  fix("11",90,320)+fix("Huile soja",300,320)+fix("4800",680,320)+fix("X2",920,320,"#193a9b")+fix("9600",1100,320)+
  fix("15",90,420)+fix("Savon simple",300,420)+fix("800",680,420)+fix("-",920,420,"#193a9b")+
  fix("40",90,520)+fix("Orange",300,520)+fix("1000",680,520)+fix("X22",920,520,"#193a9b")+fix("22000",1100,520)+"</svg>";
const products=["Riz blanc","Huile soja","Savon simple","Orange"].map(name=>({id:crypto.randomUUID(),name,stock:40}));
async function preprocess(input,mode) {
  const out=await sharp(input).rotate().resize({width:2450,height:2450,fit:"inside"}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if (mode==="ink") Scan.blueInk(out.data);
  else Scan.contrast(out.data,out.info.width,out.info.height);
  return sharp(out.data,{raw:out.info}).png().toBuffer();
}
(async()=>{
  const worker=await createWorker("fra",1,{langPath:path.resolve(__dirname,"../ocr-tools/models"),gzip:false,cacheMethod:"none"});
  try {
    const read=async(input,parameters)=>{
      await worker.setParameters(parameters);
      return Scan.fromTsv((await worker.recognize(input,{}, {text:false,tsv:true})).data.tsv);
    };
    const run=async(input,catalog)=>{
      const printed=await read(input,{tessedit_pageseg_mode:"6",tessedit_char_whitelist:""});
      const enhanced=await read(await preprocess(input,"contrast"),{tessedit_pageseg_mode:"6",tessedit_char_whitelist:""});
      const ink=await read(await preprocess(input,"ink"),{tessedit_pageseg_mode:"11",tessedit_char_whitelist:"xX0123456789"});
      return [printed,enhanced].map(scan=>{
        const dx=scan.width/ink.width,dy=scan.height/ink.height;
        scan.ink=ink.words.map(w=>({...w,x:w.x*dx,w:w.w*dx,y:w.y*dy,h:w.h*dy}));
        return {scan,output:Scan.salesProposals(scan,catalog)};
      });
    };
    const img=await sharp(Buffer.from(svg)).jpeg().toBuffer();
    const [fixture]=await run(img,products);
    console.log("Fiche témoin :",JSON.stringify(fixture.output.items.map(({name,qty,unitPrice})=>({name,qty,unitPrice}))));
    assert.ok(Scan.looksLikeSales(fixture.scan));
    const map=Object.fromEntries(fixture.output.items.map(row=>[row.name,[row.qty,row.unitPrice]]));
    assert.deepEqual(map["Riz blanc"],["7","2500"]);
    assert.deepEqual(map["Huile soja"],["2","4800"]);
    assert.deepEqual(map.Orange,["22","1000"]);
    assert.equal(map["Savon simple"],undefined);
    const state=Inventory.fresh();
    state.products=structuredClone(products);
    const seller={id:crypto.randomUUID(),name:"Vendeur test",team:"day"};
    state.people.push(seller);
    const now=Date.parse("2026-12-16T10:00:00+03:00"), photo=crypto.randomUUID();
    const fingerprint="c".repeat(64);
    Inventory.opening(state,seller.id,now);
    const lines=fixture.output.items;
    const move={personId:seller.id,kind:"out",lines,detail:"Fiche de ventes",photo,fingerprint};
    Inventory.move(state,move,now);
    assert.equal(state.products[0].stock,33);
    assert.equal(state.products[1].stock,38);
    assert.equal(state.products[2].stock,40);
    assert.equal(state.products[3].stock,18);
    assert.deepEqual(state.logs[0].photos,[photo]);
    assert.equal(state.logs[0].lines[0].unitPrice,2500);
    assert.throws(()=>Inventory.move(state,{...move,photo:crypto.randomUUID()},now),/déjà/);
    assert.throws(()=>Inventory.move(state,{...move,photo:crypto.randomUUID(),fingerprint:"b".repeat(64),lines:[{id:products[0].id,qty:999}]},now),/Stock insuffisant/);
    Inventory.validate(state);
    if (process.argv[2]) {
      const sample=await run(await fs.readFile(process.argv[2]),[]);
      for (const [index,entry] of sample.entries()) {
        console.log("Photo fournie, passe "+(index+1)+" : "+JSON.stringify(entry.output.items.map(({name,qty,unitPrice})=>({name,qty,unitPrice}))));
        await fs.writeFile(path.join(__dirname,"build","sales-sample-"+index+".json"),JSON.stringify(entry.scan));
      }
    }
  } finally { await worker.terminate(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
