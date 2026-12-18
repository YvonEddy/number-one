const {spawn}=require("node:child_process");
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");

const MAX_FRAME=8*1024*1024, MAX_PHOTO=5*1024*1024;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const seal=(key,message,aad)=>{
  const iv=crypto.randomBytes(12), cipher=crypto.createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([iv,cipher.update(message),cipher.final(),cipher.getAuthTag()]);
};
function open(key,packet,aad) {
  if (packet.length<28) throw Error("Trame invalide");
  const decipher=crypto.createDecipheriv("aes-256-gcm",key,packet.subarray(0,12));
  decipher.setAAD(Buffer.from(aad)); decipher.setAuthTag(packet.subarray(-16));
  return Buffer.concat([decipher.update(packet.subarray(12,-16)),decipher.final()]);
}
const accountRoots=()=>[process.env.OneDriveConsumer,process.env.OneDriveCommercial,process.env.OneDrive].filter(Boolean);
const inside=(base,folder)=>{
  const relative=path.relative(path.resolve(base),path.resolve(folder));
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
};

module.exports=function setup({profile,photoPath,writeAtomic,load,safeStorage,notify,validateRecord,receiverPath}) {
  const inbox=path.join(profile,"fiches-reçues"), configFile=path.join(profile,"liaison.json");
  fs.mkdirSync(inbox,{recursive:true});
  let config={};
  try {config=JSON.parse(fs.readFileSync(configFile,"utf8"));} catch(error) { if (error.code!=="ENOENT") throw error; }
  const saveConfig=()=>writeAtomic(configFile,JSON.stringify(config));
  const saveSecret=key=>{
    if (!safeStorage.isEncryptionAvailable()) throw Error("Le stockage des clés Windows est indisponible.");
    return safeStorage.encryptString(key.toString("base64url")).toString("base64");
  };
  const readSecret=encoded=>Buffer.from(safeStorage.decryptString(Buffer.from(encoded,"base64")),"base64url");
  let cloudKey=config.cloudKey?readSecret(config.cloudKey):null;
  let receiver=null, discovery=null, pairingRequested=false, closed=false;
  let bluetoothReady=false, bluetoothAddress="", phone=null, receiverError="", cloudError="", writtenAt=null, timer=null;
  let lastPhoto=null, transferError="";
  const info=()=>({bluetoothReady,bluetoothAddress,bluetoothStarting:Boolean(receiver&&!bluetoothReady),phone,
    receiverError,lastPhoto,transferError,folder:config.folder||"",cloudError,writtenAt});
  const pairingData=()=>bluetoothAddress?"N1BT1:"+bluetoothAddress:"";
  const inboxPath=id=>path.join(inbox,id+".json");
  function list() {
    const photoHashes=new Set();
    return fs.readdirSync(inbox).filter(name=>name.endsWith(".json")).map(name=>{
      try {
        const file=path.join(inbox,name);
        const item=JSON.parse(fs.readFileSync(file,"utf8"));
        if (!uuid.test(item.id)||!Number.isSafeInteger(item.capturedAt)) return null;
        const photoAvailable=fs.existsSync(photoPath(item.id));
        if (photoAvailable&&item.hash) photoHashes.add(item.hash);
        return {...item,receivedAt:item.receivedAt||Math.round(fs.statSync(file).mtimeMs),photoAvailable};
      } catch (_) { return null; }
    }).filter(Boolean).map(item=>({...item,photoAvailable:item.photoAvailable||photoHashes.has(item.hash)}))
      .sort((a,b)=>b.receivedAt-a.receivedAt||b.capturedAt-a.capturedAt);
  }
  function findPhoto(id,receipts,knownHash="") {
    const direct=photoPath(id);
    if (fs.existsSync(direct)) return direct;
    receipts ||= list();
    const hash=receipts.find(item=>item.id===id)?.hash||knownHash;
    if (typeof hash!=="string"||! /^[a-f0-9]{64}$/.test(hash)) return null;
    for (const item of receipts) if (item.hash===hash) {
      try {
        const file=photoPath(item.id);
        if (crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")===hash) return file;
      } catch (error) { if (error.code!=="ENOENT") throw error; }
    }
    return null;
  }
  function markReviewed(id,reviewed) {
    if (typeof id!=="string"||!uuid.test(id)||typeof reviewed!=="boolean") throw Error("Fiche invalide.");
    const file=inboxPath(id);
    const receipt=JSON.parse(fs.readFileSync(file,"utf8"));
    receipt.receivedAt ||= Math.round(fs.statSync(file).mtimeMs);
    if (reviewed) receipt.reviewedAt=Date.now();
    else delete receipt.reviewedAt;
    writeAtomic(file,JSON.stringify(receipt));
    schedule();
    notify("pc:update");
  }
  function mirror() {
    clearTimeout(timer);
    timer=null;
    if (!config.folder || !cloudKey) return;
    try {
      const folder=config.folder, files=path.join(folder,"Photos Number One"), receipts=path.join(folder,"Fiches reçues");
      fs.mkdirSync(files,{recursive:true});
      fs.mkdirSync(receipts,{recursive:true});
      const record=load();
      if (record===null) throw Error("Registre local illisible.");
      const current=record?JSON.parse(record):null;
      const receiptsList=list();
      const pending=receiptsList.filter(item=>!(current?.resetAt&&Math.min(item.receivedAt,item.capturedAt)<=current.resetAt));
      const ids=new Set([...(current?.logs||[]).flatMap(log=>log.photos||[]),...pending.map(item=>item.id)]);
      for (const id of ids) {
        if (!uuid.test(id)) continue;
        const target=path.join(files,id+".n1p");
        const knownHash=(current?.logs||[]).find(log=>log.photos?.includes(id))?.fingerprint;
        if (!fs.existsSync(target)) writeAtomic(target,seal(cloudKey,fs.readFileSync(findPhoto(id,receiptsList,knownHash)||photoPath(id)),"photo/"+id));
      }
      for (const item of pending) {
        const target=path.join(receipts,item.id+".n1in");
        const source=inboxPath(item.id);
        if (!fs.existsSync(target)||fs.statSync(source).mtimeMs>fs.statSync(target).mtimeMs)
          writeAtomic(target,seal(cloudKey,fs.readFileSync(source),"fiche/"+item.id));
      }
      if (record) writeAtomic(path.join(folder,"Registre Number One.n1db"),seal(cloudKey,Buffer.from(record),"registre/1"));
      writtenAt=Date.now();
      cloudError="";
    } catch (_) { cloudError="La copie OneDrive n’a pas pu être écrite. Le PC conserve le registre et réessaiera."; }
    notify("pc:update");
  }
  function schedule() {
    clearTimeout(timer);
    timer=setTimeout(mirror,1100);
    timer.unref();
  }
  function selectFolder(folder,recovery="") {
    if (!accountRoots().some(root=>inside(root,folder))) throw Error("Choisissez un sous-dossier du OneDrive synchronisé par Windows.");
    const target=path.join(folder,"Registre Number One.n1db");
    if (fs.existsSync(target) && config.folder!==folder && !recovery) {
      throw Error("Un registre existe déjà dans ce dossier. Utilisez sa clé de récupération.");
    }
    if (recovery) {
      if (!/^[a-zA-Z0-9_-]{43}$/.test(recovery)) throw Error("Clé de récupération invalide.");
      const key=Buffer.from(recovery,"base64url");
      const record=open(key,fs.readFileSync(target),"registre/1").toString("utf8");
      const parsed=JSON.parse(record);
      if (parsed.version!==1 || !Array.isArray(parsed.logs)) throw Error("Registre incompatible.");
      validateRecord?.(parsed);
      const waiting=[];
      const receipts=path.join(folder,"Fiches reçues");
      if (fs.existsSync(receipts)) for (const name of fs.readdirSync(receipts)) {
        const id=name.slice(0,-5);
        if (!name.endsWith(".n1in")||!uuid.test(id)) continue;
        waiting.push({id,bytes:open(key,fs.readFileSync(path.join(receipts,name)),"fiche/"+id)});
      }
      const ids=new Set([...parsed.logs.flatMap(log=>log.photos||[]),...waiting.map(item=>item.id)]);
      const photos=path.join(folder,"Photos Number One");
      for (const id of ids) {
        if (!uuid.test(id)) throw Error("Photo invalide.");
        const current=photoPath(id);
        if (fs.existsSync(current)) {
          const restored=open(key,fs.readFileSync(path.join(photos,id+".n1p")),"photo/"+id);
          if (!fs.readFileSync(current).equals(restored)) throw Error("La copie contient une photo différente déjà présente sur ce PC.");
        }
      }
      for (const id of ids) {
        const current=photoPath(id);
        if (!fs.existsSync(current)) writeAtomic(current,open(key,fs.readFileSync(path.join(photos,id+".n1p")),"photo/"+id));
      }
      for (const item of waiting) if (!fs.existsSync(inboxPath(item.id))) writeAtomic(inboxPath(item.id),item.bytes);
      const encoded=saveSecret(key);
      return {record,activate:()=>{cloudKey=key;config={...config,folder,cloudKey:encoded};saveConfig();schedule();}};
    }
    if (!cloudKey) { cloudKey=crypto.randomBytes(32); config.cloudKey=saveSecret(cloudKey); }
    config.folder=folder;saveConfig();schedule();
    return null;
  }
  function acceptPhoto(frame) {
    const binary=frame.length>=6&&frame.toString("ascii",0,4)==="N1P2";
    const headerSize=binary?frame.readUInt16BE(4):0;
    if (binary && (!headerSize||headerSize>4096||6+headerSize>=frame.length)) throw Error("En-tête de photo incomplet.");
    const data=JSON.parse(binary?frame.toString("utf8",6,6+headerSize):frame.toString("utf8"));
    if (data.version===1 && data.type==="hello" && typeof data.name==="string" && data.name.length<=80 &&
        !/[\x00-\x1f\x7f]/.test(data.name)) {
      phone={name:data.name.trim()||"Téléphone Android",at:Date.now()};
      notify("pc:update");
      return "hello";
    }
    if (data.version!==1 || !uuid.test(data.id)||!["stock","sale","in"].includes(data.mode) ||
        !Number.isSafeInteger(data.capturedAt) || data.capturedAt<0 || data.capturedAt>8640000000000000 ||
        (!binary&&(typeof data.jpeg!=="string" || !/^[a-zA-Z0-9+/=]+$/.test(data.jpeg)))) throw Error("Fiche reçue invalide.");
    const picture=binary?frame.subarray(6+headerSize):Buffer.from(data.jpeg,"base64");
    if (picture.length<4||picture.length>MAX_PHOTO||picture[0]!==255||picture[1]!==216||picture.at(-2)!==255||picture.at(-1)!==217)
      throw Error("Photo reçue incomplète ou JPEG invalide.");
    const hash=crypto.createHash("sha256").update(picture).digest("hex");
    const target=inboxPath(data.id);
    const receivedAt=Date.now();
    if (fs.existsSync(target)) {
      if (JSON.parse(fs.readFileSync(target,"utf8")).hash!==hash) throw Error("Identifiant déjà utilisé");
      if (!fs.existsSync(photoPath(data.id))) {writeAtomic(photoPath(data.id),picture);schedule();}
    } else {
      writeAtomic(photoPath(data.id),picture);
      writeAtomic(target,JSON.stringify({id:data.id,mode:data.mode,capturedAt:data.capturedAt,receivedAt,hash,ocr:data.ocr||null}));
      schedule();
    }
    lastPhoto=receivedAt; transferError=""; notify("pc:receipt",data.id); notify("pc:update");
    return data.id;
  }
  function preparePairing(wanted) {
    pairingRequested=wanted;
    if (!wanted) {
      if (discovery) { discovery.requestedToStop=true; discovery.stdin.end(); }
      return;
    }
    if (closed||!receiverPath||!bluetoothReady||discovery) return;
    const child=spawn(receiverPath,["--discover"],{windowsHide:true,stdio:["pipe","ignore","ignore"]});
    discovery=child;
    child.stdin.on("error",()=>{});
    child.on("error",()=>{});
    child.on("close",()=>{
      discovery=null;
      if (pairingRequested && child.requestedToStop) preparePairing(true);
    });
  }
  function start() {
    if (closed || receiver || !receiverPath) return;
    receiverError="";
    const child=spawn(receiverPath,[],{windowsHide:true,stdio:["pipe","pipe","pipe"]});
    receiver=child;
    let chunks=[], size=0, length=null, problem="", greeting=Buffer.alloc(0);
    child.stdin.on("error",()=>{});
    child.stderr.on("data",data=>{problem=(problem+data.toString()).slice(-420);});
    child.stdout.on("data",chunk=>{
      if (!bluetoothReady) {
        greeting=Buffer.concat([greeting,chunk]);
        if (greeting.length<13) return;
        if (greeting[0]!==1) return child.kill();
        const address=greeting.toString("ascii",1,13);
        if (!/^[0-9A-F]{12}$/.test(address)) return child.kill();
        bluetoothReady=true;
        bluetoothAddress=address==="000000000000"?"":address;
        chunk=greeting.subarray(13);
        greeting=Buffer.alloc(0);
        if (pairingRequested) preparePairing(true);
        notify("pc:update");
      }
      if (!chunk.length) return;
      size+=chunk.length;
      if (size>MAX_FRAME+4) return child.kill();
      chunks.push(chunk);
      if (length===null&&size>=4) {
        length=Buffer.concat(chunks,size).readUInt32BE();
        if (!length||length>MAX_FRAME) return child.kill();
      }
      if (length!==null&&size>=length+4) {
        if (size!==length+4) return child.kill();
        try {
          acceptPhoto(Buffer.concat(chunks,size).subarray(4));
          child.stdin.write(Buffer.from([1]));
        } catch (error) {
          transferError=error.code?"Écriture de la fiche impossible sur le PC ("+error.code+").":error.message;
          child.stdin.write(Buffer.from([0]));
          notify("pc:update");
        }
        chunks=[]; size=0; length=null;
      }
    });
    child.on("error",error=>{problem=error.code||"";});
    child.on("close",()=>{
      receiver=null;
      bluetoothReady=false;
      bluetoothAddress="";
      phone=null;
      discovery?.stdin.end();
      receiverError="Réception Bluetooth indisponible."+(problem.trim()?" "+problem.trim().replace(/\s*\r?\n\s*/g," "):" Vérifiez le Bluetooth dans les paramètres Windows.");
      notify("pc:update");
    });
  }
  start();
  const retries=setInterval(()=>{if (config.folder&&cloudError) mirror();},60000);
  retries.unref();
  schedule();
  return {info,list,findPhoto,markReviewed,enable:start,preparePairing,acceptPhoto,pairingData,selectFolder,schedule, recovery:()=>cloudKey?.toString("base64url")||"",
    close:()=>{closed=true;preparePairing(false);receiver?.kill();if (timer) mirror();clearInterval(retries);}};
};
module.exports.transport={seal,open};
