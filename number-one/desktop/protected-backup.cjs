const crypto=require("node:crypto");
const {promisify}=require("node:util");
const scrypt=promisify(crypto.scrypt);
const magic=Buffer.from("NUMBER-ONE-SEALED-1\n");
const limit=128*1024*1024;
const headerLength=magic.length+16+12;
const tagLength=16;

function checkPassword(password) {
  if (typeof password!=="string" || Array.from(password).length<14 || Buffer.byteLength(password)>512)
    throw new Error("Utilisez une phrase secrète de 14 caractères minimum.");
}

async function keyFor(password,salt) {
  return scrypt(password,salt,32,{N:65536,r:8,p:2,maxmem:96*1024*1024});
}

async function seal(contents,password) {
  checkPassword(password);
  if (contents.length>limit) throw new Error("La sauvegarde dépasse la limite de 128 Mio.");
  const salt=crypto.randomBytes(16), iv=crypto.randomBytes(12);
  const header=Buffer.concat([magic,salt,iv]);
  const key=await keyFor(password,salt);
  try {
    const cipher=crypto.createCipheriv("aes-256-gcm",key,iv);
    cipher.setAAD(header);
    const ciphertext=Buffer.concat([cipher.update(contents),cipher.final()]);
    return Buffer.concat([header,ciphertext,cipher.getAuthTag()]);
  } finally { key.fill(0); }
}

async function open(packet,password) {
  checkPassword(password);
  if (packet.length>limit+headerLength+tagLength || packet.length<headerLength+tagLength ||
      !packet.subarray(0,magic.length).equals(magic)) throw new Error("Format de sauvegarde protégée inconnu.");
  const header=packet.subarray(0,headerLength);
  const key=await keyFor(password,header.subarray(magic.length,magic.length+16));
  try {
    const cipher=crypto.createDecipheriv("aes-256-gcm",key,header.subarray(-12));
    cipher.setAAD(header);
    cipher.setAuthTag(packet.subarray(-tagLength));
    return Buffer.concat([cipher.update(packet.subarray(headerLength,-tagLength)),cipher.final()]);
  } catch (_) {
    throw new Error("Phrase secrète incorrecte ou fichier endommagé.");
  } finally { key.fill(0); }
}

module.exports={seal,open,checkPassword,limit,maxPacket:limit+headerLength+tagLength};
