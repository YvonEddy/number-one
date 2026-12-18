const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const photo="00000000-0000-4000-8000-000000000001";
http.createServer((req,res)=>{
  const file=req.url==="/"?"/index.html":req.url;
  const mime=file.endsWith(".js")?"text/javascript":file.endsWith(".css")?"text/css":file.endsWith(".html")?"text/html":file.endsWith(".jpg")?"image/jpeg":"application/octet-stream";
  let data;
  try {
    if (file==="/qa-phone.js") {
      data="let saved = ''; window.Phone={isDesktop:()=>true,load:()=>saved,save:data=>{saved=data;return true;},photo:()=>{window.photoResult('"+photo+"',null);},discardPhoto:()=>{},onPhoto:()=>{},onBackup:()=>{}};";
    } else if (file==="/photos/"+photo+".jpg") {
      data=fs.readFileSync(path.join(__dirname,"build","ocr-fixture.jpg"));
    } else if (/^\/(?:ocr\/)?[a-zA-Z0-9.-]+$/.test(file)) {
      data=fs.readFileSync(path.join(__dirname,"assets",file.slice(1)));
      if(file==="/index.html") data=data.toString().replace('<script defer src="/logic.js">','<script defer src="/qa-phone.js"></script><script defer src="/logic.js">');
    } else throw new Error("Unknown path");
    res.writeHead(200,{"Content-Type":mime,"Cache-Control":"no-store"});
    res.end(data);
  } catch (error) {res.writeHead(404);res.end();}
}).listen(8766,"127.0.0.1",()=>console.log("http://127.0.0.1:8766/"));
