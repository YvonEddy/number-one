const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const {randomUUID}=require("node:crypto");
require("./assets/logic.js");
const setup=require("./desktop/pc-services.cjs");
const profile=fs.mkdtempSync(path.join(__dirname,"build","binary-receipt-"));
const pc=setup({profile,photoPath:id=>path.join(profile,id+".jpg"),writeAtomic:fs.writeFileSync,load:()=>"",safeStorage:{},notify(){}});
try {
 const jpeg=fs.readFileSync(process.argv[2]);
 const frames=["in","sale","stock"].map(mode=>{
   const id=randomUUID();
   const header=Buffer.from(JSON.stringify({version:1,id,mode,capturedAt:Date.now()}));
   const start=Buffer.from("N1P2  ");
   start.writeUInt16BE(header.length,4);
   const bytes=Buffer.concat([start,header,jpeg]);
   assert.equal(pc.acceptPhoto(bytes),id);
   assert.equal(pc.acceptPhoto(bytes),id);
   assert.deepEqual(fs.readFileSync(path.join(profile,id+".jpg")),jpeg);
   return bytes;
 });
 assert.equal(pc.list().length,3);
 assert.throws(()=>pc.acceptPhoto(frames[0].subarray(0,-8)),/JPEG/);
 assert.deepEqual(pc.list().map(i=>i.mode).sort(),["in","sale","stock"]);
 const state=Inventory.fresh(),id=randomUUID(),date="2026-12-17";
 state.products.push({id,name:"CV",stock:0,retail:12000,wholesale:10000});
 assert.equal(Inventory.salePrice(state.products[0]),10000);
 delete state.products[0].wholesale;
 assert.equal(Inventory.salePrice(state.products[0]),12000);
 Inventory.move(state,{kind:"in",lines:[{id,qty:7}],detail:"Fiche d’entrée",photo:randomUUID(),sheetDate:date},Date.now());
 assert.equal(Inventory.report(state,"day",date)[0].entered,7);
 assert.equal(Inventory.validate(state).products[0].stock,7);
 Inventory.reset(state,Date.now());
 assert.deepEqual(Inventory.validate(state).logs,[]);
 assert.equal(state.products[0].stock,0);
 assert.equal(state.products[0].retail,12000);
 console.log("Trois JPEG complets et distincts reçus sans doublon, entrée, tarification et remise à zéro validées.");
} finally {pc.close();}
