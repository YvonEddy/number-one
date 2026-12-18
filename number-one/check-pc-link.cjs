const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const assert = require("node:assert/strict");
const {randomUUID, randomBytes} = require("node:crypto");
const {setTimeout: sleep} = require("node:timers/promises");
const setup = require("./desktop/pc-services.cjs");
const {seal, open, acknowledgement, PORT} = setup.transport;
const root = fs.mkdtempSync(path.join(__dirname, "build", "liaison-qa-"));
const cloud = path.join(root, "OneDrive", "Number One");
process.env.OneDriveConsumer = path.dirname(cloud);
const record = JSON.stringify({version: 1, logs: [{notes: "Vente test"}]});
const make = profile => setup({
  profile, photoPath: id => path.join(profile, id + ".jpg"),
  writeAtomic: (file, contents) => fs.writeFileSync(file, contents),
  load: () => record, notify: () => {},
  safeStorage: {isEncryptionAvailable: () => true, encryptString: Buffer.from, decryptString: data => data.toString()}
});
const profile = path.join(root, "PC");
const pc = make(profile);
const photo = Buffer.from([255,216,255,217]);
const packet = {version: 1, id: randomUUID(), mode: "sale", capturedAt: Date.now(), jpeg: photo.toString("base64"), ocr: {text: "test"}};
function send(frame) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = net.connect(PORT, "127.0.0.1", () => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(frame.length);
      socket.write(Buffer.concat([size, frame]));
    });
    socket.setTimeout(3000, () => socket.destroy(Error("timeout")));
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("error", error => error.code === "ECONNRESET" ? resolve(Buffer.concat(chunks)) : reject(error));
    socket.on("close", () => resolve(Buffer.concat(chunks)));
  });
}
async function run() {
  pc.selectFolder(cloud);
  pc.enable();
  await sleep(150);
  const encrypted = JSON.parse(fs.readFileSync(path.join(profile, "liaison.json"), "utf8")).pairKey;
  const pair = Buffer.from(Buffer.from(encrypted, "base64").toString(), "base64url");
  const data = Buffer.from(JSON.stringify(packet));
  for (let attempt = 0; attempt < 2; attempt++) {
    const frame = seal(pair, data, "NumberOne/fiche/1");
    assert.deepEqual(await send(frame), acknowledgement(pair, frame.subarray(0, 12)));
  }
  assert.equal((await send(seal(randomBytes(32), data, "NumberOne/fiche/1"))).length, 0);
  assert.equal(pc.list().length, 1);
  assert.equal(pc.list()[0].id, packet.id);
  assert.deepEqual(fs.readFileSync(path.join(profile, packet.id + ".jpg")), photo);
  await sleep(1450);
  const encryptedRecord = fs.readFileSync(path.join(cloud, "Registre Number One.n1db"));
  assert.ok(!encryptedRecord.includes("Vente test"));
  const recovery = pc.recovery();
  assert.equal(open(Buffer.from(recovery, "base64url"), encryptedRecord, "registre/1").toString(), record);
  const recoveredProfile = path.join(root, "PC restauré");
  const recovered = make(recoveredProfile);
  try {
    const restoration = recovered.selectFolder(cloud, recovery);
    assert.equal(restoration.record, record);
    assert.equal(recovered.list()[0].id, packet.id);
    assert.deepEqual(fs.readFileSync(path.join(recoveredProfile, packet.id + ".jpg")), photo);
  } finally { recovered.close(); }
  console.log("Transfert Wi-Fi simulé, doublon, clé erronée, copie chiffrée et récupération validés.");
}
run().catch(error => {console.error(error); process.exitCode = 1;}).finally(() => pc.close());
