import assert from "node:assert/strict";
import "./assets/logic.js";
const I=globalThis.Inventory;
const t=text=>Date.parse(text+"+03:00");
for (const [time,group,boss] of [
  ["2026-12-20T06:59","night",false],["2026-12-20T07:00","day",false],
  ["2026-12-20T08:00","day",true],["2026-12-20T12:00","day",false],
  ["2026-12-20T16:00","day",false],["2026-12-20T19:00","night",false],
  ["2026-12-21T16:00","day",true],["2026-12-21T19:59","night",true],
  ["2026-12-21T20:00","night",false],
]) {
  const actual=I.shift(t(time));
  assert.equal(actual.team,group,time);
  assert.equal(actual.owner,boss,time);
}
const state=I.fresh();
const [day,other,night,article1,article2,photo] = Array.from({length:6},()=>crypto.randomUUID());
state.people.push({id:day,name:"Jour",team:"day"},{id:other,name:"Jour 2",team:"day"},{id:night,name:"Nuit",team:"night"});
state.products.push({id:article1,name:"Riz",stock:12},{id:article2,name:"Eau",stock:9});
const monday="2026-12-21T";
I.opening(state,day,t(monday+"07:00"));
I.move(state,{personId:other,kind:"in",lines:[{id:article1,qty:"5"},{id:article2,qty:"3"}],detail:"Grossiste"},t(monday+"07:30"));
I.move(state,{personId:day,kind:"out",lines:[{id:article1,qty:"6"}],detail:"Vente"},t(monday+"07:45"));
assert.throws(()=>I.move(state,{personId:day,kind:"out",lines:[{id:article1,qty:"4"},{id:article2,qty:"999"}],detail:""},t(monday+"07:55")),/Stock insuffisant/);
assert.equal(state.products[0].stock,11);
assert.throws(()=>I.handoff(state,{nextId:"owner",photos:[],counts:{},note:""},t(monday+"08:00")),/photo/);
I.handoff(state,{nextId:"owner",photos:[photo],counts:{[article1]:"10",[article2]:""},note:""},t(monday+"08:00"));
assert.equal(state.logs[2].rows[0].opening,12);
assert.equal(state.logs[2].rows[0].delta,-1);
assert.equal(state.logs[2].rows[1].count,null);
assert.equal(state.products[0].stock,10);
assert.equal(state.products[1].stock,12);
assert.throws(()=>I.handoff(state,{nextId:night,photos:[photo],counts:{},note:""},t(monday+"12:00")),/disponible/);
I.handoff(state,{nextId:day,photos:[photo],counts:{},note:""},t(monday+"12:00"));
I.handoff(state,{nextId:"owner",photos:[photo],counts:{},note:""},t(monday+"16:00"));
I.handoff(state,{nextId:night,photos:[photo],counts:{},note:""},t(monday+"20:00"));
assert.equal(I.shift(t("2026-12-22T00:01")).team,"night");
assert.equal(state.active.person.id,night);
assert.deepEqual(I.validate(JSON.parse(JSON.stringify(state))),state);
assert.throws(()=>I.validate({...state,products:[{id:"<script>",name:"Invalid",stock:1}]}),/sauvegarde/);
const baseline=I.fresh();
assert.equal(I.weekStart("2026-12-16"),"2026-12-14");
assert.equal(I.weekStart("2026-12-20"),"2026-12-14");
assert.equal(I.weekStart("2026-12-21"),"2026-12-21");
assert.equal(I.shift(t("2026-12-17T06:59")).startDay,"2026-12-16");
assert.equal(I.shift(t("2026-12-17T07:00")).startDay,"2026-12-17");
assert.deepEqual(I.planned(baseline,"2026-12-16","night"),["Émile","Sam"]);
assert.deepEqual(I.planned(baseline,"2026-12-17","day"),["Alex","Morgan"]);
assert.deepEqual(I.planned(baseline,"2026-12-18","night"),["Jordan","Charlie"]);
assert.deepEqual(I.planned(baseline,"2026-12-19","day"),["Émile","Sam"]);
assert.deepEqual(I.planned(baseline,"2026-12-21","day"),[]);
const staffA={id:crypto.randomUUID(),name:"Emile",team:"day"};
const staffB={id:crypto.randomUUID(),name:"Sam",team:"day"};
baseline.people.push(staffA,staffB);
baseline.products.push({id:article1,name:"Riz",stock:8});
const firstService=t("2026-12-16T19:05");
assert.equal(I.candidates(baseline,t("2026-12-17T01:00"))[0].team,"night");
I.opening(baseline,staffA.id,firstService);
assert.ok(I.crew(baseline).some(person=>person.id===staffB.id));
I.move(baseline,{personId:staffB.id,kind:"out",lines:[{id:article1,qty:"1"}],detail:"Vente"},t("2026-12-17T06:30"));
assert.equal(baseline.logs[0].person.team,"night");
I.handoff(baseline,{nextId:staffA.id,photos:[photo],counts:{},note:""},t("2026-12-17T07:00"));
assert.equal(baseline.active.person.team,"day");
assert.equal(baseline.products[0].stock,7);
I.setPlan(baseline,"2026-12-21","day",[" JordAN ","Charlie"]);
assert.deepEqual(I.planned(baseline,"2026-12-21","day"),["JordAN","Charlie"]);
assert.throws(()=>I.setPlan(baseline,"2026-12-21","day",["Emile","Émile"]),/une seule fois/);
assert.throws(()=>I.setPlan(baseline,"2026-02-30","night",["Charlie"]),/invalide/);
I.setPlan(baseline,"2026-12-21","day",[]);
assert.ok(!baseline.planning["2026-12-21"]);
const older={...baseline};
delete older.planning;
assert.equal(I.validate(older).planning["2026-12-16"].night[0],"Émile");
assert.deepEqual(I.validate({...baseline,planning:{}}).planning,{});
console.log("Planning validé : semaine du lundi au dimanche, quatre créneaux, relève de nuit et reprise des anciens registres.");
console.log("Règles validées : horaires à Madagascar, dimanche, mouvements, passations et validation du registre.");

