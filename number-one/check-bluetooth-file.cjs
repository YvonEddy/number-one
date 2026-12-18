const fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict"), {setTimeout:sleep}=require("node:timers/promises");
const dir=path.join(__dirname,"build"), profile=fs.mkdtempSync(path.join(dir,"photo-transfer-"));
process.env.NUMBER_ONE_TEST_PHOTO=process.argv[2];
process.env.NUMBER_ONE_TEST_RECEIPT=path.join(profile,"acked");
const pc=require("./desktop/pc-services.cjs")({profile,photoPath:id=>path.join(profile,id+".jpg"),
  writeAtomic:fs.writeFileSync,load:()=>"",safeStorage:{},notify(){},receiverPath:path.join(dir,"MockBluetoothPhoto.exe")});
(async()=>{
  for(let i=0;i<50&&!fs.existsSync(process.env.NUMBER_ONE_TEST_RECEIPT);i++) await sleep(60);
  assert.equal(fs.readFileSync(process.env.NUMBER_ONE_TEST_RECEIPT,"utf8"),"ack3");
  const picture=fs.readFileSync(process.argv[2]);
  for(const line of pc.list()) assert.deepEqual(fs.readFileSync(path.join(profile,line.id+".jpg")),picture);
  assert.deepEqual(pc.list().map(row=>row.mode).sort(),["in","sale","stock"]);
  console.log("Trois photos réelles transmises par le protocole de réception et confirmées octet pour octet (liaison simulée).");
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>pc.close());
