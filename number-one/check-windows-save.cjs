const fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict"), Module=require("node:module");
const location=fs.mkdtempSync(path.join(__dirname,"build","ipc-qa-"));
const read=new Map(), inject=new Map(), callback={};
const app={
  setName(){}, commandLine:{appendSwitch(){}}, requestSingleInstanceLock:()=>true, on(){},
  getPath:key=>path.join(location,key), whenReady:()=>Promise.resolve(), quit(){throw Error("Échec du démarrage du registre");}
};
let window;
const mock={app,ipcMain:{on:(key,fn)=>read.set(key,fn),handle:(key,fn)=>inject.set(key,fn)},
  protocol:{registerSchemesAsPrivileged(){},handle(){}},safeStorage:{},
  dialog:{showErrorBox(title,message){throw Error(title+" "+message);}},
  session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}}},
  BrowserWindow:class {
    constructor(){window=this;this.webContents={send(){},on(){},setWindowOpenHandler(){},
      mainFrame:{url:"numberone://local/",routingId:7,processId:21,parent:null}};}
    isDestroyed(){return false;}
    removeMenu(){}
    loadURL(url){callback.url=url;}
  }};
const original=Module._load;
Module._load=function(name,...args){
  if (name==="electron") return mock;
  if (name==="./pc-services.cjs") return ()=>({schedule(){}});
  return original.call(this,name,...args);
};
require("./build/windows/stage/resources/app/main.cjs");
setImmediate(async()=>{
  try {
    assert.ok(callback.url);
    const locationOfStock=path.join(location,"documents","Number One","inventaire.json");
    const event={sender:window.webContents,senderFrame:null,frameId:7,processId:21};
    read.get("store:load")(event);
    assert.equal(event.returnValue,"");
    const state=global.Inventory.fresh(), id=require("node:crypto").randomUUID();
    state.people.push({id,name:"Employé test",team:"day"});
    const save=inject.get("store:write"), rename=fs.renameSync;
    let calls=0;
    fs.renameSync=function(source,target){
      if (target===locationOfStock&&++calls===1) throw Object.assign(Error("Verrou temporaire"),{code:"EPERM"});
      return rename.apply(this,arguments);
    };
    try { assert.deepEqual(await save(event,JSON.stringify(state)),{ok:true}); } finally {fs.renameSync=rename;}
    assert.equal(calls,2);
    assert.equal(JSON.parse(fs.readFileSync(locationOfStock,"utf8")).people[0].name,"Employé test");
    state.products.push({id:require("node:crypto").randomUUID(),name:"Produit test",stock:7});
    global.Inventory.inventory(state,require("node:crypto").randomUUID(),[{id:state.products[0].id,qty:4}],Date.now(),"2026-12-17");
    assert.equal((await save(event,JSON.stringify(state))).ok,true);
    assert.equal(JSON.parse(fs.readFileSync(locationOfStock,"utf8")).logs[0].sheetDate,"2026-12-17");
    const other={sender:window.webContents,senderFrame:{url:"https://example.test/",routingId:7,processId:21,parent:null}};
    assert.equal((await save(other,JSON.stringify(state))).ok,false);
    assert.equal((await save(event,'{}')).ok,false);
    fs.renameSync=function(source,target){if(target===locationOfStock) throw Object.assign(Error("Disque plein"),{code:"ENOSPC"}); return rename.apply(this,arguments);};
    try {
      const answer=await save(event,JSON.stringify(state));
      assert.equal(answer.ok,false);
      assert.match(answer.error,/Disque Windows plein/);
      assert.equal(JSON.parse(fs.readFileSync(locationOfStock,"utf8")).logs.length,1);
    } finally {fs.renameSync=rename;}
    console.log("IPC Windows : employé et inventaire enregistrés, verrou transitoire repris, refus explicites.");
    const documentFolder=path.dirname(locationOfStock);
    const photo=state.logs[0].photos[0];
    fs.writeFileSync(path.join(documentFolder,"photos",photo+".jpg"),Buffer.from([255,216,255,217]));
    const reset=await inject.get("store:reset")(event);
    assert.equal(reset.ok,true,reset.error);
    assert.equal(JSON.parse(reset.data).products[0].stock,0);
    assert.equal(JSON.parse(reset.data).logs.length,0);
    const backup=fs.readdirSync(documentFolder).find(name=>name.endsWith(".n1backup"));
    assert.ok(backup);
    const [header,backedUp,image]=fs.readFileSync(path.join(documentFolder,backup),"utf8").split(/\r?\n/);
    assert.equal(header,"NUMBER-ONE-1");
    assert.equal(JSON.parse(backedUp).logs.length,1);
    assert.ok(image.includes(photo));
    console.log("Réinitialisation Windows : stock à zéro et sauvegarde restaurable avec la photo.");
  } catch(error) {console.error(error);process.exitCode=1;}
});

