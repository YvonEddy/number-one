const {contextBridge,ipcRenderer} = require("electron");
contextBridge.exposeInMainWorld("Phone",{
  isDesktop:()=>true,
  windowMode:()=>ipcRenderer.sendSync("window:mode"),
  setWindowMode:mode=>ipcRenderer.invoke("window:set-mode",mode),
  load:()=>ipcRenderer.sendSync("store:load"),
  save:data=>ipcRenderer.invoke("store:write",data),
  resetStock:mode=>ipcRenderer.invoke("store:reset",mode),
  photo:()=>ipcRenderer.send("image:choose"),
  readDesktopPhoto:async(id,crop,mode)=>{
    const result=await ipcRenderer.invoke("ocr:read",id,crop,mode);
    if (result.error) throw new Error(result.error);
    return result.data;
  },
  discardPhoto:id=>ipcRenderer.send("image:discard",id),
  backup:exporting=>ipcRenderer.send("backup:transfer",exporting),
  protectedBackup:(mode,password)=>ipcRenderer.invoke("backup:protected",mode,password),
  onPhoto:callback=>{ipcRenderer.on("image:result",(_event,id,error)=>callback(id,error));},
  onBackup:callback=>{ipcRenderer.on("backup:result",(_event,data,error,message)=>callback(data,error,message));},
  pcInfo:()=>ipcRenderer.invoke("pc:info"),
  pcInbox:()=>ipcRenderer.invoke("pc:inbox"),
  pcReview:(id,reviewed)=>ipcRenderer.invoke("pc:review",id,reviewed),
  storeDirectory:choose=>ipcRenderer.invoke("store:directory",choose),
  pcEnable:()=>ipcRenderer.invoke("pc:enable"),
  pcPairing:wanted=>ipcRenderer.invoke("pc:pairing",wanted),
  pcBluetooth:()=>ipcRenderer.invoke("pc:bluetooth"),
  pcFolder:key=>ipcRenderer.invoke("pc:folder",key),
  pcCopy:value=>ipcRenderer.invoke("pc:copy",value),
  onPcUpdate:callback=>{ipcRenderer.on("pc:update",()=>callback());},
  onPcReceipt:callback=>{ipcRenderer.on("pc:receipt",(_event,id)=>callback(id));},
});
