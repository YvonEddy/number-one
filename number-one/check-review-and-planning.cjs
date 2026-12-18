const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),{randomUUID}=require("node:crypto");
const main={innerHTML:"",querySelectorAll:()=>[],querySelector:()=>null}, notice={textContent:""}, events={};
const at=Date.parse("2026-12-17T09:00:00+03:00"),receipt=randomUUID(), product={id:randomUUID(),name:"CV",stock:12};
const owner={id:"owner",name:"Responsable du magasin",team:"owner"}, staff=[{id:randomUUID(),name:"Aina",team:"day"},{id:randomUUID(),name:"Mamy",team:"night"}];
const state={version:1,people:staff,products:[product],active:null,planning:{},
  logs:[{kind:"in",at,person:owner,receiptId:receipt,photos:[receipt],fingerprint:"d".repeat(64),
    detail:"Fiche d’entrée",sheetDate:"2026-12-17",lines:[{id:product.id,name:"CV",qty:2,after:12,unitPrice:5000}]}]};
let register=JSON.stringify(state), reviewed=false;
class MockFormData {
  constructor(form){this.entries=form.values||[];}
  [Symbol.iterator](){return this.entries[Symbol.iterator]();}
  get(key){return this.entries.find(([k])=>k===key)?.[1]??null;}
  getAll(key){return this.entries.filter(([k])=>k===key).map(([,value])=>value);}
}
const env={crypto,FormData:MockFormData,scrollTo(){},localStorage:{getItem(){},setItem(){},removeItem(){}},queueMicrotask,
  document:{getElementById:id=>id==="main"?main:notice,querySelectorAll:()=>[],addEventListener:(name,fn)=>{events[name]=fn;}},
  Phone:{load:()=>register,save:data=>{register=data;return {ok:true};},isDesktop:()=>true,pcInfo:async()=>({}),
    pcInbox:async()=>[{id:receipt,mode:"in",capturedAt:at,photoAvailable:true,hash:"d".repeat(64),reviewedAt:reviewed?at:undefined}],
    pcReview:async(_id,status)=>{reviewed=status;},onPcUpdate(){},onPhoto(){},onBackup(){}},
  Scan:{recognize:async()=>({words:[{}]}),salesHeading:()=>true,looksLikeSales:()=>false,
    salesProposals:()=>({items:[{raw:"CV",name:"CV",id:product.id,qty:"2",unitPrice:"5000",auto:true,include:true}],columns:[]})}
};
env.window=env;vm.createContext(env);
for(const file of ["logic.js","app.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname,"assets",file),"utf8"),env,{filename:file});
const click=dataset=>events.click({target:{closest:()=>({dataset})}});
const submit=(type,values,rows=[])=>events.submit({preventDefault(){},target:{dataset:{form:type},values,
  querySelectorAll:()=>rows,querySelector:()=>null}});
const row=(qty,price)=>({querySelector:selector=>({
  '[name="use"]':{checked:true},'[name="catalog"]':{value:product.id},'[name="qty"]':{value:qty},'[name="unit-price"]':{value:price}
}[selector])});
(async()=>{
 await click({planDay:"2026-12-17",planTeam:"day"});
 assert.match(main.innerHTML,/name="planned-person"/);
 assert.match(main.innerHTML,/Aina/);
 assert.match(main.innerHTML,/Mamy/);
 await submit("plan",[["staff-picker","yes"],["planned-person","Aina"],["planned-person","Mamy"]]);
 assert.deepEqual(JSON.parse(register).planning["2026-12-17"].day,["Aina","Mamy"]);
 await click({go:"inbox"}); await new Promise(r=>setImmediate(r));
 assert.match(main.innerHTML,/Réexaminer la photo/);
 await click({reviewId:receipt,reviewStatus:"1"});
 assert.equal(reviewed,true);
 assert.match(main.innerHTML,/Enregistrée · Revue/);
 await click({reexamine:receipt});
 assert.match(main.innerHTML,/Fiche de ventes détectée/);
 await click({action:"scan-as-sales"});
 await new Promise(r=>setImmediate(r));
 assert.match(main.innerHTML,/Enregistrer la correction/);
 await submit("scan",[["sheet-date","2026-12-17"],["seller","owner"]],[row("1","5000"),row("1","3000")]);
 const saved=JSON.parse(register);
 assert.equal(saved.logs.length,1);
 assert.equal(saved.products[0].stock,8);
 assert.equal(saved.logs[0].kind,"out");
 assert.equal(saved.logs[0].lines[0].qty,2);
 assert.equal(saved.logs[0].lines[0].parts.length,2);
 assert.equal(saved.logs[0].receiptId,receipt);
 await click({log:"0"});
 assert.match(main.innerHTML,/Modifier le mouvement/);
 assert.match(main.innerHTML,/2 lignes regroupées/);
 assert.match(main.innerHTML,/8\s000 Ar/);
 console.log("Planning par sélection, revue persistée, réexamen sans doublon de mouvement et détail des deux tarifs vérifiés.");
})().catch(error=>{console.error(error);process.exitCode=1;});
