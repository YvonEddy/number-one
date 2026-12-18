const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const now=Date.parse("2026-12-17T10:00:00+03:00");
class Clock extends Date { static now(){ return now; } }
const events={}, main={innerHTML:"",querySelectorAll:()=>[]}, notice={textContent:""};
const cvsp={id:crypto.randomUUID(),name:"CV SP",stock:10};
const state={version:1,people:[],products:[cvsp],logs:[],active:null};
let saved=JSON.stringify(state), receipts=[];
const open=(raw,action)=>events.click({target:{closest:()=>({dataset:{[action||"go"]:raw}})}});
const env={Date:Clock,crypto,queueMicrotask,scrollTo(){},localStorage:{getItem(){},setItem(){},removeItem(){}},
  document:{getElementById:id=>id==="main"?main:notice,querySelectorAll:()=>[],addEventListener:(kind,fn)=>{events[kind]=fn;}},
  Phone:{load:()=>saved,save:data=>{saved=data;return true;},pcInfo:async()=>({bluetoothAddress:"112233445566"}),
    pcInbox:async()=>receipts,onPcUpdate:callback=>{events.pc=callback;},isDesktop:()=>true,onPhoto(){},onBackup(){}}};
env.window=env;
vm.createContext(env);
for(const file of ["logic.js","ocr.js","app.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname,"assets",file),"utf8"),env,{filename:file});
const word=(text,x,y,w=55,confidence=95)=>({text,x,y,w,h:26,confidence});
function sheet(id,date,confidence,hash) {
  const lines=[word("Article",290,50,90),word("Prix",672,50,75),word("Quantité",895,50,110),
    word("CVSP",290,120,104),word("12000",680,120,80),word("7",920,120,17,confidence),
    word("CVGOLD",290,180,130),word("12000",680,180,80),word("2",920,180,17),
    word("AIRTEL",290,240,110),word("1000",680,240,68),word("1",920,240,17)];
  return {id,mode:"sale",capturedAt:Date.parse(date),hash,ocr:{passes:[{width:1400,height:700,words:lines}]}};
}
const pause=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  await pause();
  open("pcSetup");
  await pause();
  assert.match(main.innerHTML,/pairing\.svg/);
  receipts=[sheet(crypto.randomUUID(),"2026-12-16T23:30:00+03:00",95,"a".repeat(64))];
  await events.pc();
  await pause();
  const after=JSON.parse(saved);
  assert.equal(after.products.length,3);
  assert.equal(after.products.find(p=>p.id===cvsp.id).stock,3);
  assert.equal(after.products.find(p=>p.name==="CVGOLD").stock,-2);
  assert.equal(after.logs[0].sheetDate,"2026-12-16");
  assert.equal(after.logs.length,1);
  assert.equal(env.Inventory.validate(after).logs.length,1);
  const daily=env.Inventory.report(after,"day","2026-12-16")[0];
  assert.equal(daily.sold,10);
  assert.equal(daily.revenue,109000);
  assert.equal(env.Inventory.report(after,"week","2026-12-17").length,7);
  assert.equal(env.Inventory.report(after,"month","2026-12-17").length,31);
  open("dashboard");
  assert.match(main.innerHTML,/Tableau de bord/);
  assert.match(main.innerHTML,/Alex et Morgan/);
  assert.match(main.innerHTML,/Dernières entrées et sorties/);
  events.change({target:{id:"report-date",value:"2026-12-16"}});
  assert.match(main.innerHTML,/109\s000 Ar/);
  receipts=[...receipts,sheet(crypto.randomUUID(),"2026-12-17T10:00:00+03:00",46,"b".repeat(64))];
  await events.pc();
  await pause();
  assert.equal(JSON.parse(saved).logs.length,1);
  open("inbox");
  await pause();
  assert.match(main.innerHTML,/À vérifier/);
  await events.pc();
  assert.equal(JSON.parse(saved).logs.length,1);
  console.log("Fiches PC : rapprochement CVSP, création CVGOLD, solde négatif traçable, date de fiche, cumuls et lecture incertaine validés.");
})().catch(error=>{console.error(error);process.exitCode=1;});


