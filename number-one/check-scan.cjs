const fs=require("node:fs/promises");
const path=require("node:path");
const assert=require("node:assert/strict");
const sharp=require("../ocr-tools/node_modules/sharp");
const {createWorker}=require("../ocr-tools/node_modules/tesseract.js");
require("./assets/ocr.js");
require("./assets/logic.js");
const svg=(items)=>'<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="700"><rect width="1400" height="700" fill="white"/>'+
  items.map(([x,y,text])=>'<text x="'+x+'" y="'+y+'" font-family="Arial" font-size="40" fill="black">'+text+'</text>').join("")+'</svg>';
const idA="11111111111111111111111111111111";
const idB="22222222222222222222222222222222";
const products=[{id:idA,name:"Riz blanc",stock:4},{id:idB,name:"Huile soja",stock:7}];
const photo="00000000-0000-4000-8000-000000000001";
(async()=>{
  const input=await sharp(Buffer.from(svg([
    [190,105,"Article"],[675,105,"Prix"],[1015,105,"Stock compté"],
    [190,225,"Riz blanc"],[675,225,"2500"],[1065,225,"18"],
    [190,345,"Huile soja"],[675,345,"4800"],[1065,345,"0"],
    [190,465,"Savon simple"],[675,465,"800"],[1065,465,"5"],
  ]))).jpeg().toBuffer();
  await fs.writeFile(path.join(__dirname,"build","ocr-fixture.jpg"),input);
  const worker=await createWorker("fra",1,{langPath:path.resolve(__dirname,"../ocr-tools/models"),gzip:false,cacheMethod:"none"});
  try {
    await worker.setParameters({tessedit_pageseg_mode:"6",preserve_interword_spaces:"1"});
    const data=await worker.recognize(input,{},{text:false,tsv:true});
    const parsed=Scan.fromTsv(data.data.tsv);
    const clean=Scan.proposals(parsed,products);
    console.log("Fiche nette :",JSON.stringify(clean));
    assert.equal(clean.items.find(p=>p.id===idA).qty,"18");
    assert.equal(clean.items.find(p=>p.id===idA).reliable,true);
    assert.equal(clean.items.find(p=>p.id===idB).qty,"0");
    assert.equal(clean.items.find(p=>p.id===idB).reliable,true);
    assert.ok(clean.items.some(p=>!p.id&&p.qty==="5"));
    const stock=Inventory.fresh();
    stock.products=structuredClone(products);
    Inventory.inventory(stock,photo,[{id:idA,name:"Riz blanc",qty:18},{id:idB,name:"Huile soja",qty:0}],Date.now());
    assert.equal(stock.products[0].stock,18);
    assert.equal(stock.products[1].stock,0);
    assert.ok(Inventory.validate(stock));

    if (process.argv[2]) {
      const metadata=await sharp(process.argv[2]).metadata();
      const details=await sharp(process.argv[2]).extract({left:Math.round(metadata.width*.02),top:Math.round(metadata.height*.04),width:Math.round(metadata.width*.59),height:Math.round(metadata.height*.67)})
        .resize({height:2450}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      Scan.contrast(details.data,details.info.width,details.info.height);
      const image=await sharp(details.data,{raw:details.info}).png().toBuffer();
      await worker.setParameters({tessedit_pageseg_mode:"6",preserve_interword_spaces:"1"});
      const scan=Scan.fromTsv((await worker.recognize(image,{}, {text:false,tsv:true})).data.tsv);
      const result=Scan.proposals(scan,[]);
      console.log("Photo fournie, recadrée :",JSON.stringify({mots:scan.words.length,lignes:result.items.length,colonnes:result.columns.length}));
    }
  } finally { await worker.terminate(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
