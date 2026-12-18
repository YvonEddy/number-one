const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const listeners={};
const main={innerHTML:"",querySelector:()=>null};
const notice={textContent:"",hidden:true};
let saved="";
class Clock extends Date {
  static now(){return Date.parse("2026-12-17T10:15:00+03:00");}
}
class TestFormData {
  constructor(form){ this.fields=Object.entries(form.values); }
  [Symbol.iterator](){return this.fields[Symbol.iterator]();}
}
const sandbox={
  document:{getElementById:id=>id==="main"?main:notice,querySelectorAll:()=>[],addEventListener:(kind,callback)=>{listeners[kind]=callback;}},
  Phone:{load:()=>saved,save:data=>{saved=data;return true;}},
  localStorage:{getItem:()=>null,setItem:()=>{}},scrollTo:()=>{},Date:Clock,FormData:TestFormData,
};
sandbox.window=sandbox;
vm.createContext(sandbox);
for(const file of ["logic.js","app.js"]) vm.runInContext(fs.readFileSync(require("node:path").join(__dirname,"assets",file),"utf8"),sandbox,{filename:file});
function click(dataset){listeners.click({target:{closest:()=>({dataset})}});}
click({go:"planning"});
assert.match(main.innerHTML,/14 décembre 2026/);
assert.equal([...main.innerHTML.matchAll(/data-plan-day=/g)].length,14);
assert.match(main.innerHTML,/Émile · Sam/);
assert.match(main.innerHTML,/Alex · Morgan/);
assert.match(main.innerHTML,/Jordan · Charlie/);
assert.match(main.innerHTML,/19 h – 07 h · jeudi 17 décembre matin/);
click({action:"plan-next"});
assert.match(main.innerHTML,/21 décembre 2026/);
assert.doesNotMatch(main.innerHTML,/Émile · Sam/);
click({planDay:"2026-12-21",planTeam:"day"});
assert.match(main.innerHTML,/Employés prévus/);
(async()=>{
await listeners.submit({preventDefault(){},target:{dataset:{form:"plan"},values:{people:"Jordan\nCharlie"}}});
assert.match(main.innerHTML,/Jordan · Charlie/);
assert.deepEqual(JSON.parse(saved).planning["2026-12-21"].day,["Jordan","Charlie"]);
click({action:"plan-prev"});
assert.match(main.innerHTML,/14 décembre 2026/);
assert.match(main.innerHTML,/Émile · Sam/);
console.log("Écrans vérifiés : semaine de test, navigation et enregistrement d’un créneau sur une nouvelle semaine.");

})().catch(error=>{console.error(error);process.exitCode=1;});
