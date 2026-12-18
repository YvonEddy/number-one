const sharp=require("../ocr-tools/node_modules/sharp");
const {createWorker}=require("../ocr-tools/node_modules/tesseract.js");
const path=require("node:path");
require("./assets/ocr.js");
(async()=>{
 const img=await sharp(process.argv[2]).rotate().toBuffer();
 const raw=await sharp(img).extract({left:865,top:211,width:225,height:1810}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const a=[0,0,0];
 for(let i=0;i<raw.data.length;i+=4){
   const r=raw.data[i],g=raw.data[i+1],b=raw.data[i+2];
   if (b-r>=9) a[0]++;
   if (b-r>=12 && b-g>=5) a[1]++;
   if (b-r>=19&&b-g>=8) a[2]++;
 }
 console.log("Chromatic pixels",a,"of",raw.info.width*raw.info.height);
 const worker=await createWorker("fra",1,{langPath:path.resolve(__dirname,"../ocr-tools/models"),gzip:false,cacheMethod:"none"});
 try {
  const name=await sharp(img).extract({left:350,top:215,width:314,height:1780}).normalize().sharpen().resize({width:500}).png().toBuffer();
  const col=await sharp(img).extract({left:865,top:211,width:225,height:1810}).normalize().sharpen().resize({width:350}).png().toBuffer();
  Scan.blueInk(raw.data);
  const blue=await sharp(raw.data,{raw:raw.info}).resize({width:350}).png().toBuffer();
  for (const [key,file,psm,allow] of [["names",name,"6",""],["gray",col,"6","xX0123456789"],["blue",blue,"6","Xx0123456789"],["blue sparse",blue,"11",""]]) {
   await worker.setParameters({tessedit_pageseg_mode:psm,tessedit_char_whitelist:allow});
   const scan=Scan.fromTsv((await worker.recognize(file,{}, {text:false,tsv:true})).data.tsv);
   console.log(key,scan.words.length,scan.words.map(w=>w.text+":"+w.y+":"+Math.round(w.confidence)).join(" ").slice(0,1100));
  }
 } finally {await worker.terminate();}
})().catch(e=>{console.error(e);process.exitCode=1;});
