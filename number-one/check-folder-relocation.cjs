const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const write=(p,text)=>fs.writeFileSync(p,text);
const root=fs.mkdtempSync(path.join(__dirname,"build","folder-change-"));
const target=path.join(root,"Nouveau dossier"),control=path.join(root,"userData"),docs=path.join(root,"documents");
fs.mkdirSync(target);
let restart=false,closed=false, opened,window;
const handlers=new Map();
const app={setName(){},commandLine:{appendSwitch(){}},requestSingleInstanceLock:()=>true,on(){},
  getPath:name=>path.join(root,name),whenReady:()=>Promise.resolve(),relaunch(){restart=true;},quit(){closed=true;}};
const mock={app,shell:{openPath:async path=>{opened=path;return "";}},dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[target]}),showErrorBox(_t,m){throw Error(m);}},
  ipcMain:{on:(key,fn)=>handlers.set(key,fn),handle:(key,fn)=>handlers.set(key,fn)},protocol:{registerSchemesAsPrivileged(){},handle(){}},safeStorage:{},
  session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}}},
  BrowserWindow:class{constructor(){window=this;this.webContents={send(){},on(){},setWindowOpenHandler(){},
    mainFrame:{url:"numberone://local/",routingId:7,processId:8,parent:null}};}isDestroyed(){return false;}removeMenu(){}loadURL(){}}
};
const original=Module._load;
Module._load=function(name,...args){
  if(name==="electron")return mock;
  if(name==="./pc-services.cjs"){const setup=original.call(this,name,...args);return options=>setup({...options,receiverPath:undefined});}
  return original.call(this,name,...args);
};
require("./build/windows/stage/resources/app/main.cjs");
Module._load=original;
setImmediate(async()=>{
 try {
   const sender={sender:window.webContents,senderFrame:null,frameId:7,processId:8};
   const initial=path.join(docs,"Number One");
   const data=JSON.stringify(Inventory.fresh());
   assert.equal((await handlers.get("store:write")(sender,data)).ok,true);
   write(path.join(initial,"registre-avant-remise-a-zero-123.n1backup"),"sauvegarde");
   await handlers.get("store:directory")(sender,false);
   assert.equal(opened,initial);
   await handlers.get("store:directory")(sender,true);
   assert.ok(restart&&closed);
   const effective=require("./desktop/storage.cjs")(control,docs,control,write);
   assert.equal(effective,target);
   assert.equal(fs.readFileSync(path.join(target,"inventaire.json"),"utf8"),data);
   assert.equal(fs.readFileSync(path.join(target,"registre-avant-remise-a-zero-123.n1backup"),"utf8"),"sauvegarde");
   assert.ok(fs.existsSync(path.join(initial,"inventaire.json")));
   console.log("Ouverture du dossier, choix du nouvel emplacement et copie du registre et des sauvegardes vérifiés.");
 }catch(error){console.error(error);process.exitCode=1;}
});
