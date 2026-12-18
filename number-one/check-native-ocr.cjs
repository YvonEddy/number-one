const assert=require("node:assert/strict");
require("./assets/ocr.js");
const width=1400,height=700;
const create=(text,x,y,w)=>({text,x,y,w,h:26,confidence:94});
const caseOne={width,height,words:[
  create("Article",290,50,90),create("PU",675,50,39),create("Quantité",890,50,110),create("vendue",1007,50,90),create("Montant",1160,50,110),
  create("GUARD",290,120,96),create("HOUSE",396,120,98),create("4",680,120,18),create("000",706,120,53),create("1",926,120,17),create("4",1160,120,20),create("000",1185,120,54),
  create("ORANGE",290,170,128),create("(50)",431,170,55),create("1",680,170,18),create("000",706,170,53),create("22",919,170,36),create("22",1160,170,37),create("000",1203,170,55),
  create("AIRTEL",290,220,110),create("1",680,220,18),create("000",706,220,53),create("1",926,220,17),create("1",1160,220,20),create("000",1185,220,54),
  create("TOTAL",290,270,90),create("24",919,270,36),create("27",1160,270,37),create("000",1203,270,55),
]};
const catalog=["GUARD HOUSE","Orange","Airtel"].map(name=>({id:crypto.randomUUID(),name}));
const parsed=Scan.salesProposals(caseOne,catalog);
assert.equal(parsed.items.length,3);
assert.deepEqual(parsed.items.map(item=>[item.name,item.qty,item.unitPrice,item.reliable]),[
  ["GUARD HOUSE","1","4000",true],["Orange","22","1000",true],["Airtel","1","1000",true]]);
assert.ok(Scan.looksLikeSales(caseOne));

let observed;
globalThis.Phone={recognizePhoto:(task,photo,sales,...bounds)=>{
  observed={photo,sales,bounds};
  queueMicrotask(()=>globalThis.ocrResult(task,JSON.stringify({
    passes:[caseOne],ink:[],fingerprint:"a".repeat(64),
  }),null));
}};
(async()=>{
  const id=crypto.randomUUID();
  const result=await Scan.recognize(id,{left:.1,top:.2,right:.9,bottom:.95},()=>{},"sale");
  assert.deepEqual(observed,{photo:id,sales:true,bounds:[.1,.2,.9,.95]});
  assert.equal(result.fingerprint,"a".repeat(64));
  assert.equal(Scan.salesProposals(result,catalog).items[1].qty,"22");
  globalThis.Phone={recognizePhoto:(task)=>queueMicrotask(()=>globalThis.ocrResult(task,null,"MODELE"))};
  await assert.rejects(()=>Scan.recognize(id,null),/OCR-MODÈLE/);
  console.log("Test passé : moteur Android sélectionné, quantités imprimées, prix espacés et erreurs identifiables.");
})().catch(error=>{console.error(error);process.exitCode=1;});
