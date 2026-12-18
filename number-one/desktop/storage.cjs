const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");

const files=["inventaire.json","inventaire-avant-recuperation.json","photos","fiches-reçues","liaison.json"];
function readSetting(file) {
  try { return fs.readFileSync(file,"utf8").trim(); }
  catch (error) { if (error.code!=="ENOENT") throw error; return ""; }
}
module.exports=function storage(control,documents,legacy,writeAtomic) {
  const desired=readSetting(path.join(control,"stock-location.txt"))||path.join(documents,"Number One");
  const marker=path.join(control,"stock-active.txt");
  const previous=readSetting(marker)||legacy;
  if (!path.isAbsolute(desired)) throw Error("Le dossier du registre doit être un chemin absolu.");
  fs.mkdirSync(desired,{recursive:true});
  const same=path.resolve(desired).toLowerCase()===path.resolve(previous).toLowerCase();
  if (!same) {
    const backups=fs.existsSync(previous)?fs.readdirSync(previous).filter(name=>/^registre-avant-remise-a-zero-\d+\.n1backup$/.test(name)):[];
    const existing=[...files,...backups].filter(name=>fs.existsSync(path.join(previous,name)));
    if (existing.length && files.some(name=>fs.existsSync(path.join(desired,name)))) {
      throw Error("Le dossier choisi contient déjà un registre Number One. Choisissez un dossier vide pour déplacer votre registre.");
    }
    const copied=[];
    const staging=path.join(desired,".migration-"+randomUUID());
    try {
      if (existing.length) fs.mkdirSync(staging);
      for (const name of existing) fs.cpSync(path.join(previous,name),path.join(staging,name),{recursive:true,errorOnExist:true,force:false});
      for (const name of existing) {
        fs.renameSync(path.join(staging,name),path.join(desired,name));
        copied.push(name);
      }
      writeAtomic(marker,desired);
    } catch (error) {
      for (const name of copied) fs.rmSync(path.join(desired,name),{recursive:true,force:true});
      throw error;
    } finally {
      if (fs.existsSync(staging)) fs.rmSync(staging,{recursive:true,force:true});
    }
  }
  return desired;
};
