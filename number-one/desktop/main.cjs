const {app,BrowserWindow,clipboard,dialog,ipcMain,nativeImage,protocol,screen,session,safeStorage,shell} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const {Readable}=require("node:stream");
const {once} = require("node:events");
const {setTimeout:delay} = require("node:timers/promises");
const {randomUUID} = require("node:crypto");
const pcServices=require("./pc-services.cjs");
const protectedBackup=require("./protected-backup.cjs");

const origin = "numberone://local";
const indexUrl = origin + "/";
const HEADER = "NUMBER-ONE-1";
const MAX_IMAGE = 12_000_000;
const idPattern = /^[a-f0-9-]{36}$/;
const assets = new Map([
  ["/",["index.html","text/html"]],
  ["/app.css",["app.css","text/css"]],
  ["/logic.js",["logic.js","text/javascript"]],
  ["/ocr.js",["ocr.js","text/javascript"]],
  ["/app.js",["app.js","text/javascript"]],
  ["/brand.png",["brand.png","image/png"]],
]);
app.setName("Number One");
app.commandLine.appendSwitch("disable-background-networking");
protocol.registerSchemesAsPrivileged([{scheme:"numberone",privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
let profile, photos, store;
let writes=Promise.resolve();
let window;
let pc;

function authorized(event) {
  if (!window || window.isDestroyed() || event.sender!==window.webContents) return false;
  const main=window.webContents.mainFrame;
  const source=event.senderFrame;
  const mainUrl=main?.url||window.webContents.getURL?.();
  const local=value=>value===indexUrl||value===origin;
  if (mainUrl && !local(mainUrl)) return false;
  if (source) return !source.parent && (local(source.url) || (!source.url && local(mainUrl))) &&
    (!main || source.routingId===main.routingId && source.processId===main.processId);
  return local(mainUrl) && main && event.frameId===main.routingId && event.processId===main.processId;
}
function photoPath(id) { return path.join(photos,id+".jpg"); }
function load() {
  try { return fs.readFileSync(store,"utf8"); }
  catch (error) { return error.code==="ENOENT" ? "" : null; }
}
function writeAtomic(target,data) {
  const temporary = target + "-" + randomUUID() + ".tmp";
  let fd;
  try {
    fd = fs.openSync(temporary,"wx");
    fs.writeFileSync(fd,data);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary,target);
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temporary); } catch (_) {}
    throw error;
  }
}
const windowModeFile=()=>path.join(app.getPath("userData"),"window-size.txt");
const minWindowWidth=450, minWindowHeight=540;
function windowMode() {
  try { return fs.readFileSync(windowModeFile(),"utf8")==="maximized"?"maximized":"windowed"; }
  catch (_) { return "windowed"; }
}
function windowedBounds({x,y,width,height}) {
  const w=Math.max(minWindowWidth,Math.min(910,width));
  const h=Math.max(minWindowHeight,Math.min(820,height));
  return {x:x+Math.max(0,Math.round((width-w)/2)),y:y+Math.max(0,Math.round((height-h)/2)),width:w,height:h};
}
ipcMain.on("window:mode",event=>{
  event.returnValue=authorized(event)?windowMode():null;
});
ipcMain.handle("window:set-mode",(event,mode)=>{
  if (!authorized(event)||!["maximized","windowed"].includes(mode)) return false;
  const bounds=mode==="windowed"?windowedBounds(screen.getDisplayMatching(window.getBounds()).workArea):null;
  writeAtomic(windowModeFile(),mode);
  if (bounds) {
    if (window.isMaximized()) window.unmaximize();
    window.setBounds(bounds);
  } else window.maximize();
  return true;
});
function queueRegisterWrite(change) {
  const write=writes.then(change);
  writes=write.catch(()=>{});
  return write;
}
async function persistRegister(data) {
  for (const pause of [0,100,250,600]) {
    if (pause) await delay(pause);
    try {
      writeAtomic(store,data);
      pc?.schedule();
      return;
    } catch (error) {
      if (pause===600||!["EACCES","EPERM","EBUSY"].includes(error.code)) throw error;
    }
  }
}
function saveRegister(data) {
  return queueRegisterWrite(()=>persistRegister(data));
}
function notify(channel,...args) {
  if (window && !window.isDestroyed()) window.webContents.send(channel,...args);
}
const validImage = b => b.length >= 4 && b.length <= MAX_IMAGE && b[0]===255 && b[1]===216 && b.at(-2)===255 && b.at(-1)===217;
function listedPhotos(data) {
  const record = JSON.parse(data);
  if (record.version!==1 || !Array.isArray(record.logs)) throw new Error("Sauvegarde invalide");
  const ids = new Set(record.logs.flatMap(entry=>entry.photos??[]));
  if ([...ids].some(id=>typeof id!=="string" || !idPattern.test(id))) throw new Error("Nom de photo invalide");
  return ids;
}
async function chooseImage() {
  const chosen = await dialog.showOpenDialog(window,{title:"Photo de la fiche",properties:["openFile"],
    filters:[{name:"Images",extensions:["jpg","jpeg","png","webp","gif","bmp"]}]});
  if (chosen.canceled) return;
  const file=chosen.filePaths[0];
  if (fs.statSync(file).size>35_000_000) throw new Error("Cette photo est trop volumineuse.");
  let image=nativeImage.createFromPath(file);
  if (image.isEmpty()) throw new Error("Cette image ne peut pas être ouverte par Windows.");
  const {width,height} = image.getSize();
  if (Math.max(width,height)>3600) image=image.resize(width>=height ? {width:3600} : {height:3600});
  const bytes=image.toJPEG(92);
  if (!validImage(bytes)) throw new Error("Impossible de copier cette photo.");
  const id=randomUUID();
  writeAtomic(photoPath(id),bytes);
  notify("image:result",id,null);
}
async function exportBackup(file,saved=load(),password=null) {
  let data=saved;
  const ids=listedPhotos(data);
  const record=JSON.parse(data);
  const hashes=new Map(record.logs.flatMap(log=>(log.photos||[]).map(id=>[id,log.fingerprint])));
  const receipts=pc?.list?.()||[];
  const references=new Map();
  const missing=new Set();
  let recovered=0;
  for (const id of ids) {
    const local=photoPath(id);
    const found=pc?.findPhoto?.(id,receipts,hashes.get(id)) || (fs.existsSync(local)?local:null);
    if (found) {
      references.set(id,found);
      if (found!==local) recovered++;
    } else missing.add(id);
  }
  if (missing.size) {
    for (const entry of record.logs) {
      const absent=entry.photos?.filter(id=>missing.has(id))||[];
      if (!absent.length) continue;
      entry.missingPhotos=[...new Set([...(entry.missingPhotos||[]),...absent])];
      entry.photos=entry.photos.filter(id=>!missing.has(id));
    }
    data=JSON.stringify(record);
  }
  if (password!==null) {
    const chunks=[];
    let length=0;
    function add(value) {
      length+=Buffer.byteLength(value)+1;
      if (length>protectedBackup.limit) throw new Error("La sauvegarde dépasse la limite de 128 Mio.");
      chunks.push(Buffer.from(value+"\n"));
    }
    add(HEADER);
    add(data);
    for (const [id,source] of references) {
      const bytes=await fs.promises.readFile(source);
      if (!validImage(bytes)) throw new Error("Photo manquante ou invalide.");
      add(id+"\t"+bytes.toString("base64"));
    }
    const plain=Buffer.concat(chunks,length);
    chunks.forEach(chunk=>chunk.fill(0));
    try { writeAtomic(file,await protectedBackup.seal(plain,password)); }
    finally { plain.fill(0); }
    return {missing:missing.size,recovered};
  }
  const temporary=file+"-"+randomUUID()+".tmp";
  const out=fs.createWriteStream(temporary,{flags:"wx"});
  const closed=once(out,"close");
  closed.catch(()=>{});
  async function line(value) { if (!out.write(value+"\n","utf8")) await once(out,"drain"); }
  try {
    await line(HEADER);
    await line(data);
    for (const [id,source] of references) {
      const bytes=await fs.promises.readFile(source);
      if (!validImage(bytes)) throw new Error("Photo manquante ou invalide");
      await line(id+"\t"+bytes.toString("base64"));
    }
    out.end();
    await closed;
    await fs.promises.rename(temporary,file);
    return {missing:missing.size,recovered};
  } catch (error) {
    out.destroy();
    await closed.catch(()=>{});
    await fs.promises.rm(temporary,{force:true}).catch(()=>{});
    throw error;
  }
}
async function restoreBackup(file,input=fs.createReadStream(file)) {
  let row=0, data, missing;
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try {
    for await (const line of lines) {
      row++;
      if (row===1) {
        if (line!==HEADER) throw new Error("Format inconnu");
      } else if (row===2) {
        data=line;
        missing=listedPhotos(line);
      } else {
        const id=line.slice(0,36);
        if (line[36]!=="\t" || line.length>16_000_036 || !missing.delete(id)) throw new Error("Photo invalide");
        const bytes=Buffer.from(line.slice(37),"base64");
        if (!validImage(bytes)) throw new Error("Image invalide");
        const target=photoPath(id);
        if (fs.existsSync(target)) {
          if (!fs.readFileSync(target).equals(bytes)) throw new Error("Photo en conflit");
        } else writeAtomic(target,bytes);
      }
    }
  } finally { lines.close(); input.destroy(); }
  if (row<2 || missing.size) throw new Error("Sauvegarde incomplète");
  return data;
}
async function transferBackup(exporting) {
  const filters=[{name:"Sauvegarde Number One",extensions:["n1backup"]}];
  if (exporting) {
    const result=await dialog.showSaveDialog(window,{title:"Exporter le registre",filters,
      defaultPath:"Number-One-"+new Date().toISOString().slice(0,10)+".n1backup"});
    if (result.canceled) return;
    const backup=await exportBackup(result.filePath);
    notify("backup:result",null,null,backup.missing?
      "Registre et photos disponibles sauvegardés. "+backup.missing+" photo(s) déjà absente(s) du PC.":
      "Sauvegarde du registre et des photos créée.");
  } else {
    const result=await dialog.showOpenDialog(window,{title:"Restaurer le registre",filters,properties:["openFile"]});
    if (result.canceled) return;
    const data=await restoreBackup(result.filePaths[0]);
    notify("backup:result",data,null,null);
  }
}
ipcMain.on("store:load",event=>{event.returnValue=authorized(event)?load():null;});
ipcMain.handle("store:write",async(event,data)=>{
  if (!authorized(event)) return {ok:false,error:"La fenêtre n’a pas accès au registre Windows. Fermez et rouvrez Number One."};
  if (typeof data!=="string") return {ok:false,error:"Données du registre illisibles."};
  try {
    global.Inventory.validate(JSON.parse(data));
  } catch (error) { return {ok:false,error:error.message}; }
  try {
    await saveRegister(data);
    return {ok:true};
  } catch (error) {
    const label=error.code==="ENOSPC"?"Disque Windows plein":error.code==="EACCES"||error.code==="EPERM"||error.code==="EBUSY"?
      "Windows bloque l’écriture du registre":"Impossible d’écrire le registre";
    return {ok:false,error:label+" · "+profile+" ("+(error.code||"erreur Windows")+")."};
  }
});
ipcMain.handle("store:reset",async (event,mode)=>{
  if (!authorized(event)) return {ok:false,error:"La fenêtre n’a pas accès au registre Windows."};
  if (!["partial","total"].includes(mode)) return {ok:false,error:"Mode de remise à zéro invalide."};
  try {
    return await queueRegisterWrite(async()=>{
      const saved=load();
      if (saved===null) throw Error("Le registre actuel est illisible.");
      const state=saved?global.Inventory.validate(JSON.parse(saved)):global.Inventory.fresh();
      const stamp=Date.now();
      const backup=saved?await exportBackup(path.join(profile,"registre-avant-remise-a-zero-"+stamp+".n1backup"),saved):{missing:0,recovered:0};
      global.Inventory.reset(state,stamp,mode);
      const data=JSON.stringify(state);
      await persistRegister(data);
      return {ok:true,data,missingPhotos:backup.missing,recoveredPhotos:backup.recovered,backedUp:Boolean(saved)};
    });
  } catch (error) {
    return {ok:false,error:"La remise à zéro a échoué dans "+profile+" ("+(error.code||error.message)+")."};
  }
});
ipcMain.on("image:choose",event=>{
  if (authorized(event)) chooseImage().catch(error=>notify("image:result",null,error.message||"Impossible de lire l’image."));
});
ipcMain.handle("ocr:read",async(event,id,crop,mode)=>{
  if (!authorized(event)||typeof id!=="string"||!idPattern.test(id)||!["sale","stock","in","handoff"].includes(mode))
    return {error:"Cette photo n’est pas accessible au moteur Windows. [OCR-PHOTO]"};
  if (crop&&(![crop.left,crop.top,crop.right,crop.bottom].every(value=>Number.isFinite(value)&&value>=0&&value<=1)||
      crop.right-crop.left<.08||crop.bottom-crop.top<.08)) return {error:"Le recadrage est trop petit. [OCR-CADRAGE]"};
  try {
    const file=pc?.findPhoto?.(id)||photoPath(id);
    return {data:await require("./ocr-engine.cjs")(file,crop,mode)};
  } catch (error) {
    return {error:"Lecture locale Windows · "+error.message+" [OCR-PC]"};
  }
});
ipcMain.on("image:discard",(event,id)=>{
  if (authorized(event) && typeof id==="string" && idPattern.test(id)) fs.promises.rm(photoPath(id),{force:true}).catch(()=>{});
});
ipcMain.on("backup:transfer",(event,exporting)=>{
  if (!authorized(event) || typeof exporting!=="boolean") return;
  transferBackup(exporting).catch(()=>notify("backup:result",null,exporting ?
    "Impossible d’écrire la sauvegarde. Vérifiez le dossier et l’espace libre." :
    "Le fichier ne correspond pas à une sauvegarde Number One complète."));
});
let protectedBackupBusy=false;
ipcMain.handle("backup:protected",async(event,mode,password)=>{
  if (!authorized(event)||!["save","restore"].includes(mode)||protectedBackupBusy)
    return {error:"La sauvegarde est indisponible ou une autre opération est en cours."};
  protectedBackupBusy=true;
  try {
    protectedBackup.checkPassword(password);
    const filters=[{name:"Sauvegarde chiffrée Number One",extensions:["n1secure"]}];
    if (mode==="save") {
      const result=await dialog.showSaveDialog(window,{title:"Créer une sauvegarde protégée",filters,
        defaultPath:"Number-One-"+new Date().toISOString().slice(0,10)+".n1secure"});
      if (result.canceled) return {};
      const backup=await exportBackup(result.filePath,load()||JSON.stringify(global.Inventory.fresh()),password);
      return {message:backup.missing?"Sauvegarde protégée créée. "+backup.missing+" photo(s) manquaient déjà sur le PC.":
        "Sauvegarde protégée créée."};
    }
    const result=await dialog.showOpenDialog(window,{title:"Ouvrir une sauvegarde protégée",filters,properties:["openFile"]});
    if (result.canceled) return {};
    const file=result.filePaths[0];
    if ((await fs.promises.stat(file)).size>protectedBackup.maxPacket) throw new Error("Fichier de sauvegarde trop volumineux.");
    const plain=await protectedBackup.open(await fs.promises.readFile(file),password);
    try { return {data:await restoreBackup(file,Readable.from([plain]))}; }
    finally { plain.fill(0); }
  } catch (error) {
    return {error:error.code?"Impossible de lire ou d’écrire ce fichier. Vérifiez son emplacement et l’espace libre.":error.message};
  } finally { protectedBackupBusy=false; }
});
ipcMain.handle("pc:info",event=>authorized(event)?{...pc.info(),profile}:null);
ipcMain.handle("pc:bluetooth",event=>authorized(event)?shell.openExternal("ms-settings:bluetooth"):null);
ipcMain.handle("pc:pairing", (event,wanted)=>{
  if (authorized(event) && typeof wanted==="boolean") pc.preparePairing(wanted);
});
ipcMain.handle("pc:inbox",event=>authorized(event)?pc.list():[]);
ipcMain.handle("pc:review",(event,id,reviewed)=>{
  if (authorized(event)) pc.markReviewed(id,reviewed);
});
ipcMain.handle("store:directory",async(event,choose)=>{
  if (!authorized(event)||typeof choose!=="boolean") return;
  if (!choose) {
    const problem=await shell.openPath(profile);
    if (problem) throw Error("Impossible d’ouvrir le dossier du registre dans Windows.");
    return;
  }
  const selected=await dialog.showOpenDialog(window,{title:"Nouveau dossier du registre",defaultPath:profile,
    properties:["openDirectory","createDirectory"]});
  if (selected.canceled) return;
  const next=fs.realpathSync(selected.filePaths[0]);
  const current=fs.realpathSync(profile).toLowerCase();
  if (next.toLowerCase()===current) return;
  if (next.toLowerCase().startsWith(current+path.sep)||current.startsWith(next.toLowerCase()+path.sep))
    throw Error("Choisissez un dossier distinct, en dehors du dossier actuel.");
  if (fs.readdirSync(next).length) throw Error("Choisissez un dossier vide pour copier le registre.");
  const probe=path.join(next,".number-one-"+randomUUID());
  const fd=fs.openSync(probe,"wx");
  fs.closeSync(fd);
  fs.unlinkSync(probe);
  await queueRegisterWrite(()=>{
    writeAtomic(path.join(app.getPath("userData"),"stock-location.txt"),next);
    app.relaunch();
    app.quit();
  });
});
ipcMain.handle("pc:enable",event=>{
  if (!authorized(event)) return null;
  pc.enable();
  return pc.info();
});
ipcMain.handle("pc:folder",async(event,recovery)=>{
  if (!authorized(event)) return null;
  const start=process.env.OneDriveConsumer||process.env.OneDrive||undefined;
  const result=await dialog.showOpenDialog(window,{title:"Dossier Number One dans OneDrive",defaultPath:start,
    properties:["openDirectory","createDirectory"]});
  if (result.canceled) return null;
  const recovered=pc.selectFolder(result.filePaths[0],typeof recovery==="string"?recovery.trim():"");
  if (recovered) {
    require("./assets/logic.js");
    const validated=global.Inventory.validate(JSON.parse(recovered.record));
    const old=load();
    if (old) writeAtomic(path.join(profile,"inventaire-avant-recuperation.json"),old);
    await saveRegister(JSON.stringify(validated));
    recovered.activate();
  }
  return {info:pc.info(),recovered:!!recovered};
});
ipcMain.handle("pc:copy",(event,value)=>{
  if (!authorized(event)) return false;
  const text=value==="recovery"?pc.recovery():"";
  if (!text) return false;
  clipboard.writeText(text);
  return true;
});

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance",()=>{ if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
app.whenReady().then(()=>{
  const legacy=app.getPath("userData");
  fs.mkdirSync(legacy,{recursive:true});
  const storage=require("./storage.cjs");
  const documents=app.getPath("documents");
  try { profile=storage(legacy,documents,legacy,writeAtomic); }
  catch (error) {
    const marker=path.join(legacy,"stock-active.txt");
    if (!fs.existsSync(marker)) throw error;
    const previous=fs.readFileSync(marker,"utf8").trim();
    if (!path.isAbsolute(previous)||!fs.existsSync(previous)) throw error;
    writeAtomic(path.join(legacy,"stock-location.txt"),previous);
    profile=storage(legacy,documents,legacy,writeAtomic);
    dialog.showErrorBox("Dossier du registre", "Le nouveau dossier n’a pas pu être utilisé. Le registre reste dans "+profile+". "+error.message);
  }
  photos=path.join(profile,"photos");
  store=path.join(profile,"inventaire.json");
  fs.mkdirSync(photos,{recursive:true});
  require("./assets/logic.js");
  pc=pcServices({profile,photoPath,writeAtomic,load,safeStorage,notify,validateRecord:global.Inventory.validate,
    receiverPath:path.join(__dirname,"BluetoothReceiver.exe")});
  protocol.handle("numberone",async request=>{
    const uri=new URL(request.url);
    if (uri.hostname!=="local" || request.method!=="GET") return new Response(null,{status:404});
    const asset=assets.get(uri.pathname);
    try {
      if (uri.pathname==="/pairing.svg" && pc.pairingData()) {
        return new Response(require("./pairing-qr.cjs")(pc.pairingData()),{headers:{
          "Content-Type":"image/svg+xml","Cache-Control":"no-store"}});
      }
      if (asset) return new Response(await fs.promises.readFile(path.join(__dirname,"assets",asset[0])),
        {headers:{"Content-Type":asset[1]+(asset[1].startsWith("text/")?"; charset=utf-8":"")}});
      const ocr=/^\/ocr\/(tesseract\.min\.js|worker\.min\.js|tesseract-core-(?:relaxedsimd-|simd-)?lstm\.wasm\.js|fra\.traineddata)$/.exec(uri.pathname);
      if (ocr) return new Response(await fs.promises.readFile(path.join(__dirname,"assets","ocr",ocr[1])),
        {headers:{"Content-Type":ocr[1].endsWith(".js")?"text/javascript; charset=utf-8":"application/octet-stream"}});
      const match=/^\/photos\/([a-f0-9-]{36})\.jpg$/.exec(uri.pathname);
      if (match) {
        const id=match[1],local=photoPath(id);
        let source=local;
        if (!fs.existsSync(local)) {
          const state=JSON.parse(load()||'{"logs":[]}');
          const linked=state.logs.find(entry=>entry.photos?.includes(id));
          source=pc?.findPhoto?.(id,undefined,linked?.fingerprint)||local;
        }
        return new Response(await fs.promises.readFile(source),
        {headers:{"Content-Type":"image/jpeg","Cache-Control":"no-store"}});
      }
    } catch (_) {}
    return new Response(null,{status:404});
  });
  session.defaultSession.setPermissionRequestHandler((_contents,_permission,cb)=>cb(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  session.defaultSession.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(_request,cb)=>cb({cancel:true}));
  const startMode=windowMode();
  const initialBounds=startMode==="windowed"?windowedBounds(screen.getPrimaryDisplay().workArea):{width:1240,height:850};
  window=new BrowserWindow({title:"Number One",...initialBounds,minWidth:minWindowWidth,minHeight:minWindowHeight,show:false,
    autoHideMenuBar:true,backgroundColor:"#f4f5ed",icon:path.join(path.dirname(process.execPath),"number-one.ico"),
    webPreferences:{preload:path.join(__dirname,"preload.cjs"),
      contextIsolation:true,sandbox:true,nodeIntegration:false}});
  window.removeMenu();
  window.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  window.webContents.on("will-navigate",event=>event.preventDefault());
  window.webContents.on("will-attach-webview",event=>event.preventDefault());
  window.once("ready-to-show",()=>{
    if (startMode==="maximized") window.maximize();
    window.show();
  });
  window.loadURL(indexUrl);
}).catch(error=>{dialog.showErrorBox("Number One",error.message); app.quit();});
app.on("window-all-closed",()=>app.quit());
app.on("before-quit",()=>pc?.close());
