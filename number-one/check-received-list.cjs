const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const date=Date.parse("2026-12-17T18:00:00+03:00");
const main={innerHTML:"",querySelectorAll:()=>[]}, notice={textContent:""}, events={};
const owner={id:"owner",name:"Yves",team:"owner"};
const savedId=randomUUID(), match=randomUUID(), pending=randomUUID();
const data={version:1,people:[],products:[],active:null,planning:{},logs:[
  {kind:"out",person:owner,at:date,detail:"Vente",receiptId:savedId,fingerprint:"a".repeat(64),photos:[savedId],lines:[]}
]};
let receipts=[];
const env={scrollTo(){},localStorage:{getItem(){},setItem(){},removeItem(){}},queueMicrotask,
  document:{getElementById:id=>id==="main"?main:notice,querySelectorAll:()=>[],addEventListener:(name,fn)=>{events[name]=fn;}},
  Phone:{load:()=>JSON.stringify(data),save:()=>true,isDesktop:()=>true,
    pcInfo:async()=>({bluetoothReady:true,bluetoothAddress:"0123456789AB"}),
    pcInbox:async()=>receipts,onPcUpdate:fn=>events.update=fn,onPcReceipt:fn=>events.received=fn,onPhoto(){},onBackup(){},
    pcPairing:async()=>{}},
  Scan:{recognize:async()=>({words:[{}]}),looksLikeSales:()=>false,proposals:()=>({items:[],columns:[],reason:"À vérifier"})}
};
env.window=env;
vm.createContext(env);
for(const file of ["logic.js","app.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname,"assets",file),"utf8"),env,{filename:file});
const click=dataset=>events.click({target:{closest:()=>({dataset})}});
const wait=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 await wait();
 await click({go:"pcSetup"});
 await wait();
 assert.match(main.innerHTML,/Réception Bluetooth/);
 const row=(id,hash)=>({id,hash,mode:"stock",capturedAt:date,receivedAt:date+100,photoAvailable:true});
 receipts=[row(savedId,"a".repeat(64)),row(match,"a".repeat(64)),row(pending,"b".repeat(64))];
 events.received(pending);
 events.update();
 await wait(); await wait();
 assert.match(main.innerHTML,/Fiches reçues du téléphone/);
 assert.match(main.innerHTML,/3 fiche\(s\) reçue\(s\)/);
 assert.match(main.innerHTML,/Photo déjà enregistrée/);
 assert.match(main.innerHTML,/Enregistrée/);
 assert.match(main.innerHTML,/À vérifier/);
 await click({pcReceipt:pending});
 assert.match(main.innerHTML,/Lire la fiche d’inventaire/);
 assert.match(main.innerHTML,/À vérifier/);
 console.log("Réception par lot : ouverture de Fiches reçues, trois statuts visibles, puis ouverture de la fiche.");
})().catch(error=>{console.error(error);process.exitCode=1;});
