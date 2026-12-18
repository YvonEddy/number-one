const fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict"), {setTimeout:sleep}=require("node:timers/promises");
const build=path.join(__dirname,"build");
const profile=fs.mkdtempSync(path.join(build,"auto-pair-"));
process.env.NUMBER_ONE_PAIR_QA=profile;
const setup=require("./desktop/pc-services.cjs");
const pc=setup({profile,photoPath:id=>path.join(profile,id+".jpg"), writeAtomic:fs.writeFileSync,
  load:()=>"",safeStorage:{},notify:()=>{},receiverPath:path.join(build,"MockBluetooth19.exe")});
const check=async predicate=>{
  const deadline=Date.now()+4500;
  while (!predicate() && Date.now()<deadline) await sleep(40);
  assert.ok(predicate());
};
(async()=>{
  pc.preparePairing(true);
  await check(()=>pc.info().phone?.name==="Telephone QA"&&fs.existsSync(path.join(profile,"ack")));
  assert.equal(pc.pairingData(),"N1BT1:0123456789AB");
  assert.equal(fs.readFileSync(path.join(profile,"ack"),"utf8"),"1");
  assert.equal(pc.list().length,0);
  await check(()=>fs.existsSync(path.join(profile,"discover-live")));
  pc.preparePairing(false);
  await check(()=>fs.existsSync(path.join(profile,"discover-ended")));
  console.log("Démarrage automatique, QR, contact sans fiche, reçu et arrêt de la visibilité vérifiés.");
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>pc.close());
