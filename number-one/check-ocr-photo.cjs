const {createWorker} = require("../ocr-tools/node_modules/tesseract.js");
const path=require("node:path");
const fs=require("node:fs");
require("./assets/ocr.js");
(async()=>{
  const worker=await createWorker("fra",1,{langPath:path.resolve(__dirname,"../ocr-tools/models"),gzip:false,cacheMethod:"none"});
  try {
    await worker.setParameters({tessedit_pageseg_mode:"11",preserve_interword_spaces:"1"});
    const result=await worker.recognize(process.argv[2],{},{text:false,tsv:true});
    const scan=globalThis.Scan.fromTsv(result.data.tsv);
    const sample=globalThis.Scan.proposals(scan,[]);
    fs.writeFileSync(path.join(__dirname,"build","scan-check.json"),JSON.stringify(scan));
    console.log(JSON.stringify({actualWords:scan.words.length,columns:sample.columns,proposals:sample.items.length,selected:sample.selected}));
  } finally { await worker.terminate(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
