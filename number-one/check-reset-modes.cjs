const fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict"), Module=require("node:module");
const {randomUUID,createHash}=require("node:crypto");
const sample=Buffer.from([255,216,255,217]), hash=createHash("sha256").update(sample).digest("hex");
const root=fs.mkdtempSync(path.join(__dirname,"build","reset-modes-"));
const handlers=new Map(), sent=[];
const app={setName(){},commandLine:{appendSwitch(){}},requestSingleInstanceLock:()=>true,on(){},
  getPath:name=>path.join(root,name),whenReady:()=>Promise.resolve(),quit(){throw Error("Démarrage impossible.");}};
let window, restore;
const mock={app,ipcMain:{on:(key,fn)=>handlers.set(key,fn),handle:(key,fn)=>handlers.set(key,fn)},
  protocol:{registerSchemesAsPrivileged(){},handle(){}},
  dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[restore]}),showErrorBox(title,message){throw Error(title+" "+message);}},
  safeStorage:{},session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}}},
  BrowserWindow:class{
    constructor(){window=this;this.webContents={send:(...args)=>sent.push(args),on(){},setWindowOpenHandler(){},mainFrame:{url:"numberone://local/",routingId:7,processId:8,parent:null}};}
    isDestroyed(){return false;}removeMenu(){}loadURL(){}
  }};
const original=Module._load;
Module._load=function(name,...args){
  if(name==="electron") return mock;
  if(name==="./pc-services.cjs") {
    const setup=original.call(this,name,...args);
    return options=>setup({...options,receiverPath:undefined});
  }
  return original.call(this,name,...args);
};
require("./build/windows/stage/resources/app/main.cjs");
Module._load=original;
const profile=path.join(root,"documents","Number One"), photoDir=path.join(profile,"photos");
const register=path.join(profile,"inventaire.json");
const read=()=>JSON.parse(fs.readFileSync(register,"utf8"));
setImmediate(async()=>{
 try {
   const event={sender:window.webContents,senderFrame:null,frameId:7,processId:8};
   const store=handlers.get("store:write"), reset=handlers.get("store:reset");
   const state=Inventory.fresh();
   const employee={id:randomUUID(),name:"Employé test",team:"day"};
   const product={id:randomUUID(),name:"Produit test",stock:6,retail:12000,wholesale:10000};
   state.people=[employee];
   state.products=[product];
   const id=randomUUID(), alias=randomUUID(), missing=randomUUID(), at=Date.now()-60000;
   state.logs=[
     {kind:"out",person:Inventory.owner,at,receiptId:id,fingerprint:hash,photos:[id],detail:"Vente",lines:[{...product,qty:1,after:6,unitPrice:12000}]},
     {kind:"inventory",person:Inventory.owner,at,photos:[missing],rows:[{...product,expected:6,count:6,delta:0}]}
   ];
   const inbox=path.join(profile,"fiches-reçues");
   for(const received of [id,alias]) fs.writeFileSync(path.join(inbox,received+".json"),JSON.stringify({id:received,hash,mode:"sale",capturedAt:at}));
   fs.writeFileSync(path.join(photoDir,alias+".jpg"),sample);
   assert.equal((await store(event,JSON.stringify(state))).ok,true);
   assert.equal((await reset(event,"unknown")).ok,false);
   const partial=await reset(event,"partial");
   assert.equal(partial.ok,true,partial.error);
   assert.equal(partial.missingPhotos,1);
   assert.equal(partial.recoveredPhotos,1);
   assert.equal(read().logs.length,0);
   assert.equal(read().products[0].stock,0);
   assert.equal(read().products[0].retail,12000);
   assert.equal(read().people.length,1);
   assert.ok(Object.keys(read().planning).length);
   const firstBackup=fs.readdirSync(profile).find(name=>name.endsWith(".n1backup"));
   restore=path.join(profile,firstBackup);
   const [header,line,content]=fs.readFileSync(restore,"utf8").split(/\r?\n/);
   assert.equal(header,"NUMBER-ONE-1");
   const backup=JSON.parse(line);
   assert.equal(backup.logs.length,2);
   assert.deepEqual(backup.logs[0].photos,[id]);
   assert.deepEqual(backup.logs[1].photos,[]);
   assert.deepEqual(backup.logs[1].missingPhotos,[missing]);
   assert.equal(content,id+"\t"+sample.toString("base64"));
   handlers.get("backup:transfer")(event,false);
   for(let i=0;i<30&&!sent.some(s=>s[0]==="backup:result");i++) await new Promise(r=>setTimeout(r,25));
   assert.equal(sent.find(s=>s[0]==="backup:result")?.[1],line);
   assert.deepEqual(fs.readFileSync(path.join(photoDir,id+".jpg")),sample);
   const total=await reset(event,"total");
   assert.equal(total.ok,true,total.error);
   const emptied=read();
   assert.deepEqual(emptied.products,[]);
   assert.deepEqual(emptied.people,[]);
   assert.deepEqual(emptied.planning,{});
   assert.deepEqual(emptied.logs,[]);
   assert.equal(emptied.active,null);
   assert.ok(fs.existsSync(restore));
   console.log("Resets partiel et total vérifiés. Sauvegarde restaurée avec un doublon récupéré et une photo absente signalée.");
 }catch(error){console.error(error);process.exitCode=1;}
});
