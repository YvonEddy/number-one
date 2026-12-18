const sharp=require("../ocr-tools/node_modules/sharp");
const {createWorker}=require("../ocr-tools/node_modules/tesseract.js");
const path=require("node:path");
require("./assets/ocr.js");
(async()=>{
 const image=await sharp(process.argv[2]).rotate().toBuffer();
 const worker=await createWorker("fra",1,{langPath:path.resolve(__dirname,"../ocr-tools/models"),gzip:false,cacheMethod:"none"});
 try {
  for (const [x,y] of [[873,245],[873,278],[873,348],[875,385],[875,420],[875,489],[875,527],[875,564],[878,601],[881,636],[887,750],[893,902],[912,1800],[917,1851],[924,1902],[929,1950]]) {
   const raw=await sharp(image).extract({left:x,top:y-22,width:130,height:44}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
   Scan.blueInk(raw.data);
   const fit=await sharp(raw.data,{raw:raw.info}).resize({width:390}).flatten({background:"#fff"}).extend({top:15,bottom:15,left:20,right:20,background:"#fff"}).png().toBuffer();
   const vals=[];
   for(const mode of ["7","13"]){
    await worker.setParameters({tessedit_pageseg_mode:mode,tessedit_char_whitelist:"xX0123456789"});
    vals.push((await worker.recognize(fit,{}, {text:true})).data.text.trim());
   }
   console.log(y,JSON.stringify(vals));
  }
 } finally {await worker.terminate();}
})().catch(e=>{console.error(e);process.exitCode=1;});
