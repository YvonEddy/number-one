const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const callbacks={};
const main={innerHTML:"",querySelector:()=>null}, notice={textContent:""};
const store=new Map();
const staff={id:"11111111111111111111111111111111",name:"Yves Test",team:"day"};
const product={id:"22222222222222222222222222222222",name:"Orange",stock:50};
const photo="00000000-0000-4000-8000-000000000044";
const time=Date.parse("2026-12-16T10:00:00+03:00");
let saved=JSON.stringify({version:1,people:[staff],products:[product],logs:[],active:{person:staff,at:time,start:0}});
class Clock extends Date { static now(){ return time; } }
class TestFormData {
  constructor(form){this.values=Object.entries(form.values);}
  get(name){return this.values.find(([key])=>key===name)?.[1]||null;}
  [Symbol.iterator](){return this.values[Symbol.iterator]();}
}
const env={Date:Clock,FormData:TestFormData,scrollTo(){},localStorage:{getItem:key=>store.get(key),setItem:(key,val)=>store.set(key,val),removeItem:key=>store.delete(key)},
  document:{getElementById:id=>id==="main"?main:notice,querySelectorAll:()=>[],addEventListener:(kind,fn)=>{callbacks[kind]=fn;}},
  Phone:{load:()=>saved,save:data=>{saved=data;return true;},photo:()=>env.photoResult(photo,null)},
  Scan:{recognize:async()=>({fingerprint:"a".repeat(64),words:[]}),salesProposals:()=>({columns:[],items:[
    {id:product.id,name:product.name,raw:product.name,qty:"22",unitPrice:"1000",include:true,reliable:true}
  ]})}
};
env.window=env;
vm.createContext(env);
for(const file of ["logic.js","app.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname,"assets",file),"utf8"),env,{filename:file});
const click=dataset=>callbacks.click({target:{closest:()=>({dataset})}});
(async()=>{
  click({go:"out"});
  assert.match(main.innerHTML,/Scanner une fiche de ventes/);
  click({action:"sale-camera"});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(main.innerHTML,/Lire la fiche de ventes/);
  assert.match(main.innerHTML,/Quantité vendue/);
  const row={querySelector:selector=>({
    '[name="use"]':{checked:true},'[name="catalog"]':{value:product.id},'[name="qty"]':{value:"22"},'[name="unit-price"]':{value:"1000"},
  }[selector])};
  await callbacks.submit({preventDefault(){},target:{dataset:{form:"scan"},values:{seller:staff.id},querySelectorAll:()=>[row]}});
  const restored=JSON.parse(saved);
  assert.equal(restored.products[0].stock,28);
  assert.deepEqual(restored.logs[0].photos,[photo]);
  assert.match(main.innerHTML,/Registre/);
  click({log:"0"});
  assert.match(main.innerHTML,/Fiche de ventes/);
  assert.match(main.innerHTML,/Montant des ventes/);
  assert.match(main.innerHTML,/22\s?000 Ar/);
  console.log("Interface testée : photo de vente, quantité à valider, sortie 22, montant 22 000 Ar et photo conservée.");
})().catch(error=>{console.error(error);process.exitCode=1;});

