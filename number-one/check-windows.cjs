const {app,dialog,nativeImage}=require("electron");
const fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const profile=path.join(__dirname,"build","windows-qa-"+randomUUID());
fs.mkdirSync(profile,{recursive:true});
app.setPath("userData",profile);
const record=path.join(profile,"inventaire.json");
const backup=path.join(profile,"test.n1backup");
const fixture=path.join(profile,"fixture.jpg");
dialog.showSaveDialog=async()=>({canceled:false,filePath:backup});
dialog.showOpenDialog=async(_window,opts)=>({canceled:false,filePaths:[opts.filters[0].extensions.includes("n1backup")?backup:fixture]});
const log=(text)=>fs.appendFileSync(process.argv.find(value=>value.endsWith("windows-pass.log")),text+"\n");
app.on("browser-window-created",(_event,win)=>{
  win.hide();
  const contents=win.webContents;
  contents.on("console-message",(_event,details)=>{ if (details.level==="error") log(details.message); });
  contents.once("did-finish-load",async()=>{
    try {
      fs.writeFileSync(fixture,nativeImage.createFromBitmap(Buffer.from([20,120,30,255]),{width:1,height:1}).toJPEG(85));
      const js=(f,...args)=>contents.executeJavaScript("(" + f.toString() + ")(" + args.map(JSON.stringify).join(",") + ")");
      assert.equal(await js(()=>document.querySelector("h1").textContent),"Inventaire");
      await js(()=>{
        document.querySelector('[data-go="stock"]').click();
        document.querySelector('[data-go="product"]').click();
        let form=document.querySelector("form");
        form.elements.name.value="Article test";
        form.elements.stock.value="9";
        form.requestSubmit();
        document.querySelector('[data-go="team"]').click();
        for (const name of ["Test A","Test B"]) {
          document.querySelector('[data-go="person"]').click();
          const form=document.querySelector("form");
          form.elements.name.value=name;
          form.elements.team.value=Inventory.shift(Date.now()).team;
          form.requestSubmit();
        }
        document.querySelector('[data-go="home"]').click();
        document.querySelector('[data-go="opening"]').click();
        form=document.querySelector("form");
        form.elements.person.selectedIndex=1;
        form.requestSubmit();
        document.querySelector('[data-go="in"]').click();
        form=document.querySelector("form");
        form.elements.product.selectedIndex=1;
        form.elements.qty.value="3";
        form.requestSubmit();
        document.querySelector('[data-go="handoff"]').click();
        document.querySelector('[data-action="gallery"]').click();
      });
      for(let i=0;i<30 && !await js(()=>!!document.querySelector("#draft-photos img"));i++) await new Promise(r=>setTimeout(r,100));
      assert.ok(await js(()=>!!document.querySelector("#draft-photos img")));
      await js(()=>{
        const form=document.querySelector("form");
        form.elements.next.selectedIndex=1;
        form.querySelector('[name^="count-"]').value="11";
        form.requestSubmit();
        document.querySelector('[data-action="export"]').click();
      });
      for(let i=0;i<30 && !fs.existsSync(backup);i++) await new Promise(r=>setTimeout(r,100));
      assert.ok(fs.existsSync(backup));
      const backupText=fs.readFileSync(backup,"utf8").trim().split(/\r?\n/);
      assert.equal(backupText.length,3);
      assert.equal(backupText[0],"NUMBER-ONE-1");
      assert.equal(JSON.parse(backupText[1]).products[0].stock,11);
      const snapshot=JSON.parse(fs.readFileSync(record,"utf8"));
      assert.equal(snapshot.logs[1].rows[0].delta,-1);
      assert.equal(snapshot.logs[1].photos.length,1);
      fs.unlinkSync(path.join(profile,"photos",snapshot.logs[1].photos[0]+".jpg"));
      await js(()=>{window.confirm=()=>true; document.querySelector('[data-action="import"]').click();});
      for(let i=0;i<30 && !await js(()=>document.getElementById("notice").textContent.includes("restaurés"));i++) await new Promise(r=>setTimeout(r,100));
      assert.ok(await js(()=>document.getElementById("notice").textContent.includes("restaurés")));
      assert.ok(fs.existsSync(path.join(profile,"photos",snapshot.logs[1].photos[0]+".jpg")));
      log("OK : Windows, affichage, entrée, photo, passation, sauvegarde et restauration.");
      app.exit(0);
    } catch(error) { log(error.stack); app.exit(1); }
  });
});
setTimeout(()=>{log("Délai du test Windows dépassé");app.exit(2);},25000).unref();
require("./build/windows/stage/resources/app/main.cjs");
