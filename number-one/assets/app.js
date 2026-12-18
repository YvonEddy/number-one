(() => {
  "use strict";
  const I = Inventory;
  const main = document.getElementById("main");
  const toast = document.getElementById("notice");
  const label = {in:"Entrée",out:"Sortie",handoff:"Passation",inventory:"Fiche de stock"};
  const fmt = new Intl.DateTimeFormat("fr",{dateStyle:"medium",timeStyle:"short",timeZone:"Indian/Antananarivo"});
  const dayFmt = new Intl.DateTimeFormat("fr",{weekday:"long",day:"numeric",month:"long",timeZone:"Indian/Antananarivo"});
  const planDate = new Intl.DateTimeFormat("fr",{weekday:"long",day:"numeric",month:"long",timeZone:"UTC"});
  const weekDate = new Intl.DateTimeFormat("fr",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});
  const esc = value => String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const id = () => crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,"0")).join("");
  const fmtCount = n => new Intl.NumberFormat("fr").format(n);
  const ariary = n => fmtCount(n)+" Ar";
  const desktop = typeof window.Phone?.isDesktop === "function" && window.Phone.isDesktop();
  const pcMode=desktop && typeof Phone.pcInfo==="function";
  const cameraMode=typeof window.Phone?.queueToPc==="function";
  const preferenceKey="number-one-preferences";
  const defaultPreferences={
    startup:"home", density:"comfortable", period:"day", showOwner:true,
    showMetrics:true, showLatest:true, showTeam:true, showArchives:true,
    receiptMode:"auto", openInbox:true
  };
  const preferenceChoices={
    startup:[["home","Accueil"],["dashboard","Tableau de bord"],["inbox","Fiches reçues"]],
    density:[["comfortable","Confortable"],["compact","Compacte"]],
    period:[["day","Jour"],["week","Semaine"],["month","Mois"]],
    receiptMode:[["auto","Lire et enregistrer si toutes les lignes sont fiables"],
      ["confirm","Lire automatiquement et attendre la validation"],
      ["manual","Lire seulement quand j’ouvre la fiche"]]
  };
  function readPreferences() {
    const defaults={...defaultPreferences};
    if (!pcMode) return defaults;
    try {
      const saved=JSON.parse(localStorage.getItem(preferenceKey)||"null");
      for (const key of Object.keys(defaults)) {
        const value=saved?.[key];
        if (preferenceChoices[key]?.some(([choice])=>choice===value) ||
            (typeof defaults[key]==="boolean" && typeof value==="boolean")) defaults[key]=value;
      }
    } catch (_) {}
    return defaults;
  }
  let preferences=readPreferences();
  const portrait="/brand.png";
  if (desktop && document.body) {
    document.body.classList.add("desktop-app");
    const mark=document.getElementById("brand-mark");
    const image=document.createElement("img");
    image.src=portrait;
    image.alt="";
    if (mark) {
      const fallback=mark.textContent;
      image.addEventListener("error",()=>{mark.textContent=fallback;});
      mark.replaceChildren(image);
    }
  }
  let state, page = preferences.startup, args = {}, filter = {person:"",date:"",kind:""}, search = "", loadingError = false;
  let draft = {};
  let localWrites=Promise.resolve();
  const savingForms=new WeakSet();
  let resetPending=false;
  let scanReview=null, scanBusy=false;
  let planWeek=null;
  let pcInfo=null, pcInbox=[], workbookTab="stock";
  const openedReceipts=new Set();
  const receiptReviews=new Map();
  let pcRefreshVersion=0, deliveryPending=false, inboxLoaded=false;
  let reportPeriod=preferences.period, reportDate=null;
  const nameKey = text => text.trim().normalize("NFC").toLocaleLowerCase("fr");
  try {
    const raw = Phone.load();
    if (raw === null) throw new Error("Lecture impossible");
    state = raw ? I.validate(JSON.parse(raw)) : I.fresh();
  } catch (error) { loadingError = true; }
  try {
    draft = JSON.parse(localStorage.getItem("passation") || "{}");
    if (!Array.isArray(draft.photos)) draft.photos = [];
  } catch (_) { draft = {photos:[]}; }
  if (state && draft.photos.some(id=>state.logs.some(entry=>entry.kind==="handoff" && entry.photos?.includes(id)))) {
    draft = {photos:[]};
    saveDraft();
  }

  function saveDraft() {
    try { localStorage.setItem("passation",JSON.stringify(draft)); } catch (_) {}
  }
  function commit(change) {
    const write=localWrites.then(async()=>{
      const next=JSON.parse(JSON.stringify(state));
      change(next);
      const saved=await Phone.save(JSON.stringify(next));
      if (saved!==true && saved?.ok!==true)
        throw new Error(saved?.error||(desktop?"La fenêtre Windows n’a pas reçu la confirmation d’enregistrement.":
          "Le téléphone n’a pas pu écrire le registre. Vérifiez l’espace disponible."));
      state=next;
    });
    localWrites=write.catch(()=>{});
    return write;
  }
  function announce(text) {
    toast.textContent = text;
    toast.hidden = !text;
  }
  function go(name,params={}) {
    if (loadingError) return;
    if (cameraMode) name="home";
    if (pcMode && typeof Phone.pcPairing==="function" && (page==="pcSetup")!==(name==="pcSetup"))
      Phone.pcPairing(name==="pcSetup").catch(()=>{});
    page = name; args = params;
    announce("");
    render();
    window.scrollTo(0,0);
    if (name==="pcSetup"||name==="inbox") refreshPc();
  }
  const back = target => '<button type="button" class="btn quiet toplink" data-go="'+target+'">Retour</button>';
  const head = (title,sub="") => '<header class="heading"><h1>'+esc(title)+'</h1>'+(sub?'<p class="muted">'+esc(sub)+'</p>':"")+'</header>';
  const action = (text,target,style="") => '<button type="button" class="btn '+style+'" data-go="'+target+'">'+esc(text)+'</button>';
  const option = (value,text,selected) => '<option value="'+esc(value)+'"'+(value === selected?' selected':'')+'>'+esc(text)+'</option>';
  const personOptions = (people,selected="",prompt="Choisir une personne") => option("",prompt,selected)+people.map(p=>option(p.id,p.name+" · "+I.teams[p.team],selected)).join("");
  const button = (text,act,style="") => '<button type="button" class="btn '+style+'" data-action="'+act+'">'+esc(text)+'</button>';
  const error = '<p class="err" role="alert"></p>';
  function settings() {
    const select=(key,label)=>'<label>'+label+'<select name="'+key+'">'+
      preferenceChoices[key].map(([value,text])=>option(value,text,preferences[key])).join("")+'</select></label>';
    const checkbox=(key,label)=>'<label class="setting-toggle"><input type="checkbox" name="'+key+'"'+
      (preferences[key]?' checked':'')+'>'+label+'</label>';
    const mode=Phone.windowMode?.()||"windowed";
    return '<div class="stack">'+head("Paramètres","Préférences de Number One sur ce PC")+
      (typeof Phone.setWindowMode==="function"?'<form class="panel form" data-form="window-size">'+error+
        '<h2>Fenêtre Windows</h2><div class="window-size-controls"><label>Taille de la fenêtre<select name="mode">'+
        option("windowed","Fenêtre normale",mode)+option("maximized","Grande fenêtre maximisée",mode)+
        '</select></label><button type="submit" class="btn primary">Appliquer la taille</button></div></form>':"")+
      '<form class="form" data-form="preferences">'+error+'<div class="settings-grid">'+
      '<section class="panel stack"><h2>Affichage</h2>'+
      select("startup","Écran à l’ouverture")+select("density","Densité des tableaux")+select("period","Période par défaut du tableau de bord")+
      checkbox("showOwner","Photo du propriétaire sur l’accueil")+
      checkbox("showMetrics","Compteurs d’entrées et de sorties sur l’accueil")+
      checkbox("showLatest","Derniers mouvements sur l’accueil et le tableau de bord")+
      checkbox("showTeam","Horaires et équipe prévue")+'</section>'+
      '<section class="panel stack"><h2>Fiches reçues</h2>'+select("receiptMode","Traitement des nouvelles fiches")+
      '<p class="muted">Les photos reçues restent dans Fiches reçues. Vous pouvez les ouvrir pour vérifier ou corriger les quantités.</p>'+
      checkbox("openInbox","Ouvrir Fiches reçues si une fiche arrive pendant la liaison")+
      checkbox("showArchives","Afficher les fiches archivées après une remise à zéro")+'</section></div>'+
      '<div class="buttons"><button type="submit" class="btn primary">Enregistrer les paramètres</button>'+
      button("Rétablir les préférences par défaut","reset-preferences")+'</div></form>'+
      '<section class="panel stack"><h2>Liaison et stockage</h2><div class="buttons">'+
      action("Bluetooth et QR code","pcSetup")+button("Ouvrir le dossier du registre","directory-open")+
      button("Modifier le dossier du registre","directory-change")+button("Choisir le dossier OneDrive","cloud-folder")+
      '</div></section>'+
      '<section class="panel stack"><h2>Sauvegarde du registre</h2><div class="buttons">'+
      (typeof Phone.protectedBackup==="function"?action("Sécurité et sauvegarde protégée","security","primary"):"")+
      button("Exporter une sauvegarde","export")+button("Restaurer une sauvegarde","import")+
      '</div></section></div>';
  }
  function security() {
    const backupForm=(mode,title,submit)=>'<form class="panel form" data-form="protected-backup" data-mode="'+mode+'">'+error+
      '<h2>'+title+'</h2><label>Phrase secrète<input type="password" name="password" minlength="14" maxlength="128" required autocomplete="'+
      (mode==="save"?"new-password":"current-password")+'"></label>'+
      (mode==="save"?'<label>Confirmer la phrase secrète<input type="password" name="confirmation" minlength="14" maxlength="128" required autocomplete="new-password"></label>':"")+
      '<button class="btn primary" type="submit">'+submit+'</button></form>';
    return '<div class="stack security-screen">'+back("settings")+
      '<section class="security-heading">'+head("Sécurité des données","Chiffrez une copie du registre et de ses photos avant de la conserver ou de la partager.")+'</section>'+
      '<section class="panel stack"><h2>Protection des sauvegardes</h2><p>Le fichier .n1secure est chiffré avec AES-256-GCM. Choisissez une phrase secrète d’au moins 14 caractères et conservez-la séparément. Elle est nécessaire pour restaurer le fichier.</p>'+
      '<p class="muted">Le registre actif et les photos restent dans le dossier Windows. Pour les protéger si le PC est perdu ou volé, utilisez le chiffrement du lecteur Windows. La copie OneDrive possède son propre chiffrement.</p></section>'+
      '<div class="settings-grid">'+backupForm("save","Créer une copie protégée","Enregistrer la copie")+
      backupForm("restore","Récupérer une copie protégée","Ouvrir une copie")+'</div></div>';
  }
  function savePreferences(next) {
    localStorage.setItem(preferenceKey,JSON.stringify(next));
    if (next.period!==preferences.period) reportPeriod=next.period;
    preferences=next;
    render();
    announce("Paramètres enregistrés sur ce PC.");
    refreshPc();
  }
  const save = (text,target) => '<div class="form-actions">'+action("Annuler",target)+'<button class="btn primary" type="submit">'+esc(text)+'</button></div>';
  const activePeople = () => state.people.filter(p=>!p.archived);
  const sortedProducts = () => [...state.products].sort((a,b)=>a.name.localeCompare(b.name,"fr"));
  const kindTag = kind => '<span class="kind '+kind+'">'+label[kind]+'</span>';

  function phonePanel() {
    let status={};
    try { status=JSON.parse(Phone.pcLinkStatus()); } catch (_) {}
    return '<div class="stack">'+head("Fiches du magasin","Photographiez la fiche. Le registre principal se trouve sur le PC.")+
      '<section class="hero"><span class="tag">'+(status.host?"PC associé · "+esc(status.host):"PC à associer")+'</span>'+
      '<h2>Photographier une fiche</h2><p class="muted">La photo est envoyée au PC. Le PC la lit dès réception.</p>'+
      '<div class="buttons">'+button("Fiche d’entrée","phone-in","lime")+button("Fiche de vente","phone-sale","light")+
      button("Comptage du stock","phone-stock","light")+'</div>'+
      '<div class="buttons">'+button("Choisir une photo d’inventaire","phone-stock-gallery","quiet")+
      button("Choisir une photo d’entrée","phone-in-gallery","quiet")+
      button("Choisir une photo de ventes","phone-sale-gallery","quiet")+'</div></section>'+
      '<section class="panel stack"><h2>Envois au PC</h2><div id="pc-phone-status" aria-live="polite">'+phoneStatus(status)+'</div>'+
      '<div class="buttons">'+(typeof Phone.scanPairing==="function"?button("Associer · Scanner le QR code","phone-pair-qr","primary"):"")+
      (typeof Phone.sendPendingNow==="function"?button("Envoyer les fiches en attente","phone-send-now"):"")+'</div>'+
      '<details><summary>Choisir un PC déjà appairé</summary><form class="form" data-form="pair-pc">'+error+'<label>Ordinateur<select name="address" required>'+
      option("","Choisir le PC",status.address||"")+(status.devices||[]).map(device=>option(device.address,device.name,status.address)).join("")+
      '</select></label><div class="buttons">'+savePairButton()+button("Paramètres Bluetooth","phone-bluetooth")+
      button("Actualiser la liste","phone-refresh")+'</div></form></details></section>'+
      (state?.logs.length||state?.products.length?'<section class="panel stack"><h2>Ancien registre du téléphone</h2><p class="muted">Exportez-le une fois si vous devez reprendre ces données sur le PC.</p>'+
      '<div>'+button("Exporter l’ancien registre","export")+'</div></section>':"")+'</div>';
  }
  const savePairButton=()=>'<button class="btn primary" type="submit">Associer le PC</button>';
  function phoneStatus(status) {
    const link=status.connecting?"Connexion au PC…":status.linkError||
      (status.host&&status.linkAt?"Connexion confirmée à "+status.host+" · "+fmt.format(status.linkAt):"");
    return (link?'<p class="meta">'+esc(link)+'</p>':"")+(status.sending?'<p class="meta">Envoi d’une fiche en cours…</p>':"")+
      '<p><strong>'+fmtCount(status.pending||0)+'</strong> fiche(s) en attente</p>'+
      (status.last?'<p class="muted">Dernier envoi reçu · '+esc(fmt.format(status.last))+'</p>':"")+
      (status.error?'<p class="muted">'+esc(status.error)+'</p>':"");
  }
  async function refreshPc(delivery=false) {
    if (!pcMode) return;
    if (delivery===true) deliveryPending=true;
    const version=++pcRefreshVersion;
    let result;
    try { result=await Promise.all([Phone.pcInfo(),Phone.pcInbox()]); }
    catch (_) { return; }
    if (version!==pcRefreshVersion) return;
    const initial=inboxLoaded?new Set(pcInbox.map(item=>item.id)):null;
    [pcInfo,pcInbox]=result;
    inboxLoaded=true;
    const delivered=deliveryPending||Boolean(initial&&pcInbox.some(item=>!initial.has(item.id)));
    deliveryPending=false;
    if (preferences.openInbox&&delivered&&page==="pcSetup"&&state) {
      go("inbox");
      announce("Fiche reçue. Son état s’affiche dans la liste.");
      return;
    }
    const receipt=preferences.receiptMode!=="manual" && state && !resetPending && !scanBusy && page!=="scan" && [...pcInbox].reverse().find(item=>
      !openedReceipts.has(item.id)&&!receivedAlready(item)&&item.photoAvailable!==false);
    if (receipt) return readPhoto(receipt.id,receipt.mode,null,receipt,true,true);
    if (page==="pcSetup"||page==="inbox") render();
  }
  function pcSetup() {
    const info=pcInfo||{};
    return '<div class="stack">'+head("Liaison téléphone et PC","Un seul stock · Number One")+
      '<section class="panel stack"><h2>Réception Bluetooth</h2><p class="muted">Sur le téléphone, touchez Associer et visez le QR code de ce PC.</p>'+
      (info.receiverError?'<p class="err">'+esc(info.receiverError)+'</p>':"")+
      (info.bluetoothReady?'<p class="meta">Prêt à recevoir les fiches</p>':
        !info.receiverError?'<p class="muted">Activation du Bluetooth…</p>':"")+
      (info.phone?'<p class="meta">Téléphone reconnu · '+esc(info.phone.name)+' · '+esc(fmt.format(info.phone.at))+'</p>':"")+
      (info.lastPhoto?'<p class="meta">Dernière photo reçue · '+esc(fmt.format(info.lastPhoto))+'</p>':"")+
      (info.transferError?'<p class="err">'+esc(info.transferError)+'</p>':"")+
      (info.bluetoothAddress?'<img class="pairing-qr" src="/pairing.svg" alt="QR code Bluetooth à scanner avec Number One sur le téléphone">':
        info.bluetoothReady?'<p class="muted">Adresse Bluetooth indisponible. Utilisez les paramètres Windows pour associer le téléphone.</p>':"")+
      '<div class="buttons">'+(info.receiverError?button("Réessayer la connexion","enable-pc","primary"):"")+
      button("Paramètres Bluetooth","pc-bluetooth")+'</div></section>'+
      (info.profile?'<section class="panel stack"><h2>Registre sur ce PC</h2><p>'+esc(info.profile)+'</p>'+
        (typeof Phone.storeDirectory==="function"?'<div class="buttons">'+button("Ouvrir le dossier","directory-open")+
          button("Modifier le dossier du registre","directory-change")+'</div>':"")+'</section>':"")+
      '<section class="panel stack"><h2>Sauvegarde automatique OneDrive</h2>'+
      '<p class="muted">Choisissez le dossier Number One dans le OneDrive synchronisé sur ce PC. Le registre et les photos y sont copiés automatiquement sous forme chiffrée.</p>'+
      (info.folder?'<p><strong>'+esc(info.folder)+'</strong></p>':"")+
      (info.writtenAt?'<p class="meta">Dernière copie dans le dossier OneDrive · '+esc(fmt.format(info.writtenAt))+'</p>':"")+
      (info.cloudError?'<p class="err">'+esc(info.cloudError)+'</p>':"")+
      '<div class="buttons">'+button("Choisir le dossier OneDrive","cloud-folder","primary")+
      (info.folder?button("Copier la clé de récupération","cloud-key"):"")+'</div>'+
      '<details><summary>Récupérer un registre OneDrive</summary><form class="form" data-form="recover-cloud">'+error+
      '<label>Clé du registre<input name="key" autocomplete="off" required></label><button class="btn" type="submit">Ouvrir une sauvegarde OneDrive</button></form></details></section></div>';
  }
  const archivedReceipt=item=>Boolean(state.resetAt&&Math.min(item.capturedAt,item.receivedAt||item.capturedAt)<=state.resetAt);
  const recordedReceipt=item=>state.logs.findIndex(log=>log.receiptId===item.id);
  const duplicateReceipt=item=>item.hash&&state.logs.some(log=>log.fingerprint===item.hash);
  const receivedAlready=item=>archivedReceipt(item)||recordedReceipt(item)>=0||duplicateReceipt(item)||Boolean(item.reviewedAt);
  function receiptRow(item,archived=false) {
    const index=recordedReceipt(item);
    const duplicate=index<0&&duplicateReceipt(item);
    const processing=scanBusy&&scanReview?.receipt?.id===item.id;
    const status=archived?"Avant la remise à zéro":index>=0?"Enregistrée":duplicate?"Photo déjà enregistrée":
      item.photoAvailable===false?"Photo indisponible":item.reviewedAt?"Classée comme revue":
      processing?"Lecture en cours":openedReceipts.has(item.id)?"À vérifier":"À traiter";
    const attrs=!archived&&index>=0?' data-log="'+index+'"':
      (!archived&&!duplicate&&item.photoAvailable!==false?' data-pc-receipt="'+esc(item.id)+'"':
        item.photoAvailable!==false?' data-photo="'+esc(item.id)+'"':"");
    const title=item.mode==="sale"?"Fiche de ventes":item.mode==="in"?"Fiche d’entrée":"Inventaire";
    const content='<span class="row-copy"><strong>'+title+'</strong><span class="muted">'+
      esc(fmt.format(item.capturedAt))+'</span></span><span class="tag">'+status+
      (item.reviewedAt&&(archived||index>=0||duplicate)?" · Revue":"")+'</span>';
    const headline=attrs?'<button type="button" class="log"'+attrs+'>'+content+'</button>':'<div class="row">'+content+'</div>';
    return '<div class="receipt-item">'+headline+'<div class="buttons">'+
      (item.photoAvailable!==false?'<button type="button" class="btn quiet" data-reexamine="'+esc(item.id)+'">Réexaminer la photo</button>':"")+
      (typeof Phone.pcReview==="function"?'<button type="button" class="btn quiet" data-review-id="'+esc(item.id)+'" data-review-status="'+
        (item.reviewedAt?"0":"1")+'">'+(item.reviewedAt?"Rouvrir la revue":"Classer comme revue")+'</button>':"")+'</div></div>';
  }
  function inbox() {
    const current=pcInbox.filter(item=>!archivedReceipt(item));
    const archived=pcInbox.filter(archivedReceipt);
    const pending=current.filter(item=>!receivedAlready(item)&&item.photoAvailable!==false).length;
    return '<div class="stack">'+head("Fiches reçues du téléphone",
      current.length+" fiche(s) reçue(s) · "+pending+" à traiter")+
      '<section class="panel stack">'+(current.length?current.map(item=>receiptRow(item)).join(""):
        '<p class="empty">Aucune fiche reçue dans le registre actif.</p>')+
      '</section>'+(preferences.showArchives&&archived.length?'<details class="panel"><summary>Fiches reçues avant la remise à zéro ('+archived.length+
      ')</summary>'+archived.map(item=>receiptRow(item,true)).join("")+'</details>':"")+
      '<div>'+action("Configurer la liaison","pcSetup")+'</div></div>';
  }
  function logList(logs,editable=false) {
    return logs.length ? logs.map(({entry,index})=>{
      const text = entry.kind === "handoff" ? entry.person.name+" → "+entry.next.name :
        (entry.kind==="inventory"?entry.rows:entry.lines).map(l=>l.name).join(", ");
      const row='<button type="button" class="log" data-log="'+index+'"><span class="row-copy"><strong>'+esc(text)+'</strong><span class="muted">'+
        esc(entry.sheetDate||fmt.format(entry.at))+' · '+esc(entry.kind==="handoff" ? entry.photos.length+" photo(s)" : entry.person.name)+'</span></span>'+kindTag(entry.kind)+'</button>';
      return editable&&entry.kind!=="handoff"?'<div class="row">'+row+
        '<button type="button" class="btn quiet" data-edit-log="'+index+'">Modifier</button></div>':row;
    }).join("") : '<p class="empty">Aucun enregistrement à afficher.</p>';
  }
  function schedule(at) {
    const planned = I.shift(at);
    const assigned = I.planned(state,planned.startDay,planned.team);
    return '<div class="panel"><div class="head section-head"><h2>Horaires de la boutique</h2>'+action("Voir le planning","planning","quiet")+'</div>'+
      '<div class="row"><span>Équipe de jour</span><strong>07 h – 19 h</strong></div>'+
      '<div class="row"><span>Équipe de nuit</span><strong>19 h – 07 h</strong></div>'+
      '<div class="row"><span class="row-copy"><strong>Responsable du magasin</strong><span class="muted">Relais facultatif · dimanche matin seulement</span></span><span>08 h – 12 h<br>16 h – 20 h</span></div>'+
      '<p class="meta solo-button">'+(planned.owner?"Le patron peut prendre le relais maintenant.":"Créneau actuel · "+I.teams[planned.team])+'</p>'+
      (assigned.length?'<p class="muted">Employés prévus · '+esc(assigned.join(" et "))+'</p>':"")+'</div>';
  }
  function home() {
    const at = Date.now(), today = I.shift(at).day;
    let incoming=0, outgoing=0;
    for (const row of I.totals(state.logs.filter(row=>I.logDay(row)===today)).values()) {
      incoming+=row.in; outgoing+=row.out;
    }
    const active=state.active;
    const latest=state.logs.map((entry,index)=>({entry,index})).reverse().slice(0,5);
    const canShareBackup=typeof Phone.shareBackup==="function";
    const photoSize=typeof Phone.photoBytes==="function" ? Phone.photoBytes() : null;
    return '<div class="stack">'+head("Inventaire",dayFmt.format(at))+
      '<div class="'+(desktop&&preferences.showOwner?"home-intro":"")+'">'+
      '<section class="hero"><span class="tag">'+(active?"Service en cours":"Aucun service ouvert")+'</span><h2>'+
      (active?esc(active.person.name):"Qui prend le service ?")+'</h2><p class="muted">'+
      (active?esc(I.teams[active.person.team]+" · depuis "+fmt.format(active.at)):"Ajoutez les employés, puis désignez la personne responsable du stock.")+
      '</p><div class="buttons">'+(active?action("Faire une passation","handoff","lime"):
        (activePeople().length || I.shift(at).owner?action("Ouvrir le service","opening","lime"):action("Ajouter un employé","team","lime")))+
      '</div></section>'+
      (desktop&&preferences.showOwner?'<section class="owner-card" aria-label="Propriétaire de Number One">'+
        '<div class="owner-name"><h2>Number One</h2><p>Responsable du magasin</p><span>Propriétaire</span></div>'+
        '<img width="176" height="143" src="'+portrait+'" alt="Portrait de Responsable du magasin"></section>':"")+'</div>'+
      (preferences.showMetrics?'<section class="metrics" aria-label="Mouvements du jour"><div class="panel metric in"><span class="muted">Entrées aujourd’hui</span><strong>'+fmtCount(incoming)+
      '</strong><span class="muted">unités reçues</span></div><div class="panel metric out"><span class="muted">Sorties aujourd’hui</span><strong>'+fmtCount(outgoing)+
      '</strong><span class="muted">unités sorties</span></div></section>':"")+
      '<div class="actions">'+action("+ Nouvelle entrée","in","primary")+action("− Nouvelle sortie","out")+'</div>'+
      (pcMode?'<div>'+action("Tableau de bord","dashboard")+'</div>':"")+
      (active && (active.person.id==="owner" ? !I.shift(at).owner : !I.sameShift(at,active.at))?'<p class="panel warning">Le créneau de '+esc(active.person.name)+' est terminé. Enregistrez la passation pour mettre à jour le responsable.</p>':"")+
      (preferences.showLatest?'<section class="panel"><div class="head section-head"><h2>Derniers mouvements</h2>'+action("Tout voir","history","quiet")+
      '</div>'+logList(latest)+'</section>':"")+(preferences.showTeam?schedule(at):"")+
      '<section class="panel stack"><h2>Sauvegarde et transfert</h2><p class="muted">Le fichier de sauvegarde contient le registre et ses photos. Enregistrez-le dans le dossier Number One de votre OneDrive pour y accéder sur l’autre appareil.</p>'+
      (photoSize===null?"":'<p class="meta">Photos sur ce téléphone · '+new Intl.NumberFormat("fr",{maximumFractionDigits:1}).format(photoSize/1000000)+' Mo</p>')+
      '<div class="buttons">'+button("Exporter une sauvegarde","export")+
      (canShareBackup?button("Partager vers OneDrive","share-backup","primary"):"")+button("Restaurer une sauvegarde","import")+'</div></section></div>';
  }
  function catalogRows(term) {
    const found = sortedProducts().filter(p=>p.name.toLocaleLowerCase("fr").includes(term.toLocaleLowerCase("fr").trim()));
    return found.length ? found.map(p=>'<div class="row"><span class="row-copy"><strong>'+esc(p.name)+'</strong><span class="muted">'+
      (p.stock<0?"Stock à compter":p.stock?"Quantité disponible":"En rupture")+'</span></span><span class="number">'+fmtCount(p.stock)+'</span><button class="btn quiet" data-product="'+p.id+'">Modifier</button></div>').join("") :
      '<p class="empty">'+(state.products.length?"Aucun article trouvé.":"Ajoutez vos articles et leur quantité de départ.")+'</p>';
  }
  const workbookTabs={price:"Prix des articles",in:"Entrées",out:"Sorties",stock:"Inventaire",today:"Ventes du jour",month:"Chiffre d’affaires"};
  function sheetTable(headers,rows) {
    return rows.length?'<div class="table-wrap"><table class="sheet"><thead><tr>'+headers.map(header=>'<th scope="col">'+esc(header)+'</th>').join("")+
      '</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>':
      '<p class="empty">Aucune ligne à afficher.</p>';
  }
  const priceLabel=v=>v==null?"—":ariary(v);
  const lineTotal=(kind,line)=>{
    const total=I.amountSummary(kind,line);
    return total.priced?ariary(total.amount)+(total.unpriced?" · partiel":""):"—";
  };
  const unitLabel=line=>line.parts?
    (line.parts.every(part=>part.unitPrice===line.parts[0].unitPrice)?priceLabel(line.parts[0].unitPrice):"Prix multiples"):
    priceLabel(line.unitPrice);
  function todayTeam(at) {
    const current=I.shift(at);
    const today=current.day;
    const slots=[
      [I.addDays(today,-1),"night","00 h – 07 h"],
      [today,"day","07 h – 19 h"],
      [today,"night","19 h – 07 h le lendemain"],
    ];
    return '<section class="panel stack"><div class="head"><h2>Équipe prévue aujourd’hui</h2>'+
      action("Voir le planning","planning","quiet")+'</div>'+
      slots.map(([date,team,hours])=>{
        const names=I.planned(state,date,team);
        const active=current.startDay===date&&current.team===team;
        return '<div class="row"><span>'+esc(hours)+(active?' <span class="on-duty">En cours</span>':"")+
          '</span><strong>'+esc(names.length?names.join(" et "):"Équipe non renseignée")+'</strong></div>';
      }).join("")+
      (state.active?'<p class="meta">Responsable du service ouvert · '+esc(state.active.person.name)+'</p>':"")+'</section>';
  }
  function dashboard() {
    const at=Date.now(), today=I.shift(at).day;
    const movements=state.logs.map((entry,index)=>({entry,index})).filter(({entry})=>entry.kind==="in"||entry.kind==="out")
      .sort((a,b)=>I.logDay(b.entry).localeCompare(I.logDay(a.entry))||b.entry.at-a.entry.at);
    const lastMovement=movements[0]&&I.logDay(movements[0].entry);
    const date=reportDate||(movements.some(({entry})=>I.logDay(entry)===today)?today:lastMovement||today);
    const days=I.report(state,reportPeriod,date);
    const sum=key=>days.reduce((total,row)=>total+row[key],0);
    const kpis=[["Entrées nettes",fmtCount(sum("entered"))+" unités"],["Sorties",fmtCount(sum("sold"))+" unités"],
      ["Ventes chiffrées",ariary(sum("revenue"))],["Achats renseignés",ariary(sum("cost"))]];
    const metrics=kpis.map(([label,value])=>'<div class="panel metric"><span class="muted">'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>').join("");
    return '<div class="stack">'+head("Tableau de bord","Number One · Dates de Madagascar")+(preferences.showTeam?todayTeam(at):"")+
      '<section class="panel stack"><div class="buttons">'+[["day","Jour"],["week","Semaine"],["month","Mois"]].map(([key,label])=>
        button(label,"report-"+key,key===reportPeriod?"primary":"")).join("")+'</div>'+
      '<label>Date de référence<input id="report-date" type="date" value="'+esc(date)+'"></label>'+
      '<div class="buttons">'+button("Aujourd’hui","report-today")+
      (lastMovement&&lastMovement!==today?button("Date du dernier mouvement","report-latest"):"")+'</div>'+
      '<p class="meta">'+esc(planDate.format(new Date(days[0].date+"T00:00:00Z")))+
      (days.length>1?' – '+esc(planDate.format(new Date(days.at(-1).date+"T00:00:00Z"))):"")+'</p></section>'+
      '<section class="metrics">'+metrics+'</section>'+
      '<section class="panel stack">'+sheetTable(["Date","Entrées nettes","Sorties","Abîmés","Ventes chiffrées","Achats renseignés","Fiches","Comptages"],
        days.map(row=>[esc(row.date),fmtCount(row.entered),fmtCount(row.sold),fmtCount(row.damaged),ariary(row.revenue),ariary(row.cost),
          fmtCount(row.sheets),fmtCount(row.counts)]))+
      ((sum("noPrice")||sum("noCost"))?'<p class="muted">'+fmtCount(sum("noPrice"))+' unité(s) vendue(s) sans prix · '+fmtCount(sum("noCost"))+' ligne(s) d’achat sans montant</p>':"")+
      '</section>'+(preferences.showLatest?'<section class="panel stack"><h2>Dernières entrées et sorties</h2>'+logList(movements.slice(0,6))+'</section>':"")+'</div>';
  }
  function workbook() {
    const today=I.shift(Date.now()).day;
    const movements=state.logs.filter(log=>log.kind==="in"||log.kind==="out");
    const products=sortedProducts();
    const price=product=>products.find(item=>item.id===product);
    const title=workbookTabs[workbookTab];
    let columns,rows;
    if (workbookTab==="price") {
      columns=["Article","Description","Prix normal","Prix de gros","Prix d’achat","Marge normale","Remarques",""];
      rows=products.map(p=>[esc(p.name),esc(p.description||"—"),priceLabel(p.retail),priceLabel(p.wholesale),priceLabel(p.purchase),
        p.retail==null||p.purchase==null?"—":ariary(p.retail-p.purchase),esc(p.notes||"—"),
        '<button type="button" class="btn quiet" data-product="'+p.id+'">Modifier</button>']);
    } else if (workbookTab==="stock") {
      columns=["Article","Description","Stock initial","Entrées livrées","Sorties","Abîmés","Ajustements","Stock disponible"];
      const totals=I.totals(movements), adjustments=new Map(), damaged=new Map();
      for (const log of movements) if (log.kind==="in") for (const line of log.lines) {
        damaged.set(line.id,(damaged.get(line.id)||0)+(line.damaged||0));
      }
      for (const log of state.logs) if (log.kind==="handoff"||log.kind==="inventory") for (const row of log.rows) {
        adjustments.set(row.id,(adjustments.get(row.id)||0)+(row.delta||0));
      }
      rows=products.map(p=>{
        const {in:added=0,out:removed=0}=totals.get(p.id)||{}, net=adjustments.get(p.id)||0;
        const broken=damaged.get(p.id)||0;
        return [esc(p.name),esc(p.description||"—"),fmtCount(p.stock-added+removed-net),fmtCount(added+broken),
          fmtCount(removed),fmtCount(broken),fmtCount(net),fmtCount(p.stock)];
      });
    } else if (workbookTab==="month") {
      columns=["Mois","Unités sorties","Unités sans prix saisi","Total des ventes chiffrées"];
      const months=new Map();
      for (const move of movements) if (move.kind==="out") {
        const period=I.logDay(move).slice(0,7), total=months.get(period)||{qty:0,unknown:0,sales:0};
        for (const line of move.lines) {
          const money=I.amountSummary("out",line);
          total.qty+=line.qty;
          total.unknown+=money.unpriced;
          total.sales+=money.amount;
        }
        months.set(period,total);
      }
      rows=[...months].sort(([a],[b])=>b.localeCompare(a)).map(([month,total])=>[esc(month),fmtCount(total.qty),fmtCount(total.unknown),ariary(total.sales)]);
    } else {
      const entries=workbookTab==="in";
      columns=entries?["Date","Grossiste","Article","Responsable","Qté livrée","Abîmés","P.U.","Montant payé"]:
        ["Date","Article","Responsable","Qté sortie","P.U. confirmé","Montant confirmé"];
      rows=movements.filter(log=>log.kind===(entries?"in":"out")&&(workbookTab!=="today"||I.logDay(log)===today)).reverse()
        .flatMap(log=>log.lines.map(line=>entries?[esc(log.sheetDate||fmt.format(log.at)),esc(log.detail||"—"),esc(line.name),esc(log.person.name),fmtCount(line.qty),
          fmtCount(line.damaged||0),unitLabel(line),lineTotal("in",line)]:
          [esc(log.sheetDate||fmt.format(log.at)),esc(line.name),esc(log.person.name),fmtCount(line.qty),unitLabel(line),lineTotal("out",line)]));
    }
    return '<div class="stack">'+head("Classeur Number One","Registre d’un seul magasin")+
      '<div class="buttons">'+Object.entries(workbookTabs).map(([id,name])=>button(name,"wb-"+id,id===workbookTab?"primary":"")).join("")+'</div>'+
      '<section class="panel stack"><div class="head"><h2>'+esc(title)+'</h2>'+
      (workbookTab==="price"?action("Ajouter un article","product"):"")+'</div>'+sheetTable(columns,rows)+'</section></div>';
  }
  function stock() {
    return '<div class="stack">'+head("Stock","Quantités disponibles dans la boutique.")+
      '<div class="buttons">'+action("+ Ajouter un article","product")+button(desktop?"Lire une photo de fiche":"Scanner une fiche",desktop?"stock-gallery":"stock-camera","primary")+
      (desktop?"":button("Choisir une photo","stock-gallery"))+'</div><section class="panel stack">'+
      '<label>Rechercher un article <input id="search" type="search" value="'+esc(search)+'" placeholder="Nom de l’article"></label>'+
      '<div id="catalog">'+catalogRows(search)+'</div></section>'+
      (typeof Phone.resetStock==="function"?'<section class="panel stack"><h2>Remise à zéro</h2>'+
        '<div class="row"><span class="row-copy"><strong>Remise à zéro partielle</strong><span class="muted">Vide les mouvements et remet les quantités à zéro. Conserve les articles, les prix, les employés et le planning.</span></span>'+
        button("Remise à zéro partielle","reset-partial")+'</div>'+
        '<div class="row"><span class="row-copy"><strong>Remise à zéro totale</strong><span class="muted">Vide aussi le catalogue, les prix, les employés et le planning.</span></span>'+
        button("Remise à zéro totale","reset-total","danger")+'</div></section>':"")+'</div>';
  }
  function productPage() {
    const p = state.products.find(p=>p.id===args.id);
    return '<section class="stack">'+back("stock")+head(p?"Modifier l’article":"Ajouter un article")+
      '<form class="panel form" data-form="product">'+error+'<label>Nom de l’article<input name="name" value="'+esc(p?.name)+'" required maxlength="80"></label>'+
      (p?'<p class="muted">Le stock change avec les entrées, les sorties et les comptages de passation.</p>':
        '<label>Quantité de départ<input name="stock" type="number" inputmode="numeric" required min="0" max="1000000" value="0"></label>')+
      (pcMode?'<label>Description<input name="description" maxlength="140" value="'+esc(p?.description)+'"></label><div class="pair">'+
        [["retail","Prix normal"],["wholesale","Prix de gros"],["purchase","Prix d’achat"]].map(([key,label])=>
        '<label>'+label+' (Ar)<input type="number" inputmode="numeric" min="0" max="10000000" name="'+key+'" value="'+esc(p?.[key])+'"></label>').join("")+
        '</div><label>Remarques<input name="notes" maxlength="140" value="'+esc(p?.notes)+'"></label>':"")+
      save("Enregistrer","stock")+'</form></section>';
  }
  function team() {
    let content = "";
    for (const [team,title] of Object.entries(I.teams)) {
      const members = team === "owner" ? [I.owner] : activePeople().filter(p=>p.team===team);
      content += '<section class="panel"><h2 class="team-title">'+title+'</h2>'+
        (members.length ? members.map(p=>'<div class="row"><span class="row-copy"><strong>'+esc(p.name)+'</strong><span class="muted">'+
          (p.id==="owner"?"Propriétaire":state.active?.person.id===p.id?"Responsable du service":"Employé")+'</span></span>'+
          (p.id==="owner"?"":'<button type="button" class="btn quiet" data-person="'+p.id+'">Modifier</button>')+'</div>').join("") :
          '<p class="empty">Aucun employé dans cette équipe.</p>')+'</section>';
    }
    return '<div class="stack">'+head("Équipe",activePeople().length+" / 10 employés actifs")+
      (activePeople().length < 10 ? '<div class="buttons">'+action("+ Ajouter un employé","person","primary")+'</div>':"")+content+schedule(Date.now())+'</div>';
  }
  const formatPlanDate = (day,fmt=planDate) => fmt.format(new Date(day+"T00:00:00Z"));
  const plannedHours = (day,team) => team==="day" ? "07 h – 19 h" :
    "19 h – 07 h · "+formatPlanDate(I.addDays(day,1))+" matin";
  function planning() {
    const today=I.shift(Date.now()).day;
    const current=I.weekStart(today);
    if (!planWeek) planWeek=current;
    const sections=Array.from({length:7},(_,i)=>{
      const day=I.addDays(planWeek,i);
      const slots=["day","night"].map(team=>{
        const people=I.planned(state,day,team);
        return '<button type="button" class="plan-slot '+(people.length?"assigned":"")+'" data-plan-day="'+day+'" data-plan-team="'+team+'">'+
          '<span class="plan-time">'+(team==="day"?"Jour":"Nuit")+' <small>'+esc(plannedHours(day,team))+'</small></span>'+
          '<strong>'+esc(people.length?people.join(" · "):"À planifier")+'</strong></button>';
      }).join("");
      return '<section class="panel plan-day"><div class="head"><h2>'+esc(formatPlanDate(day))+'</h2>'+
        (day===today?'<span class="tag">Aujourd’hui</span>':"")+'</div>'+slots+'</section>';
    }).join("");
    return '<div class="stack">'+head("Planning hebdomadaire",
      "Du "+formatPlanDate(planWeek,weekDate)+" au "+formatPlanDate(I.addDays(planWeek,6),weekDate))+
      '<section class="panel stack"><div class="pair">'+button("Semaine précédente","plan-prev")+button("Semaine suivante","plan-next")+'</div>'+
      '<div class="plan-jump"><label>Aller à une semaine<input type="date" id="plan-picker" value="'+planWeek+'"></label>'+
      (planWeek!==current?button("Cette semaine","plan-now"):"")+'</div>'+
      (planWeek!=="2026-12-14" && Object.keys(state.planning).some(day=>I.weekStart(day)==="2026-12-14")?
        '<div>'+button("Voir la semaine de test","plan-test","quiet")+'</div>':"")+
      '</section>'+sections+'</div>';
  }
  function planEdit() {
    const {day,team}=args;
    const existing=I.planned(state,day,team);
    const employees=activePeople();
    const optionFor=(name,active)=>'<label class="plan-person"><input type="checkbox" name="planned-person" value="'+esc(name)+'"'+
      (existing.some(value=>nameKey(value)===nameKey(name))?" checked":"")+'><span>'+esc(name)+(active?"":" · ancien planning")+'</span></label>';
    return '<section class="stack">'+back("planning")+head(I.teams[team],formatPlanDate(day)+" · "+plannedHours(day,team))+
      '<form class="panel form" data-form="plan">'+error+
      '<input type="hidden" name="staff-picker" value="yes">'+[team,team==="day"?"night":"day"].map(slot=>{
        const list=employees.filter(person=>person.team===slot);
        return list.length?'<fieldset><legend>'+esc(I.teams[slot])+'</legend>'+list.map(person=>optionFor(person.name,true)).join("")+'</fieldset>':"";
      }).join("")+existing.filter(name=>!employees.some(person=>nameKey(person.name)===nameKey(name))).map(name=>optionFor(name,false)).join("")+
      (!employees.length?'<p class="muted">Ajoutez des employés pour les rendre disponibles dans le planning.</p>'+
        '<div>'+action("Ouvrir l’équipe","team")+'</div>':"")+
      save("Enregistrer le créneau","planning")+'</form></section>';
  }
  function personPage() {
    const p = state.people.find(p=>p.id===args.id);
    return '<section class="stack">'+back("team")+head(p?"Modifier l’employé":"Ajouter un employé")+
      '<form class="panel form" data-form="person">'+error+'<label>Nom de l’employé<input name="name" value="'+esc(p?.name)+'" required maxlength="70"></label>'+
      '<label>Équipe<select name="team">'+option("day","Jour · 07 h – 19 h",p?.team)+option("night","Nuit · 19 h – 07 h",p?.team)+'</select></label>'+
      (p&&p.id!==state.active?.person.id?'<div>'+button("Archiver cet employé","archive","quiet")+'</div>':"")+
      save("Enregistrer","team")+'</form></section>';
  }
  function opening() {
    const people = I.candidates(state,Date.now());
    return '<section class="stack">'+back("home")+head("Ouvrir le service","Choisissez le responsable qui prend le stock maintenant.")+
      (people.length?'<form class="panel form" data-form="opening">'+error+'<label>Responsable<select name="person" required>'+
        personOptions(people,people.length===1?people[0].id:"")+'</select></label>'+save("Ouvrir le service","home")+'</form>':
        '<div class="panel stack"><p class="empty">Aucun employé disponible pour le créneau actuel.</p>'+action("Gérer l’équipe","team","primary")+'</div>')+schedule(Date.now())+'</section>';
  }
  function line(kind,item={},hasStock=true) {
    return '<div class="movement-line"><label>Article<select name="product" required>'+option("","Choisir un article","")+
      sortedProducts().map(p=>option(p.id,p.name+(hasStock?" ("+p.stock+")":""),item.id)).join("")+
      '</select></label><label>Quantité<input name="qty" type="number" inputmode="numeric" min="'+(kind==="inventory"?0:1)+
      '" max="1000000" value="'+esc(item.qty??1)+'" required></label>'+
      '<button type="button" class="btn remove" aria-label="Retirer cette ligne" data-action="remove-line">×</button>'+
      (kind!=="inventory"&&pcMode?'<div class="unit-price pair"><label>'+ (kind==="in"?"Prix d’achat unitaire (Ar)":"Prix unitaire (Ar)")+
        '<input name="unit-price" type="number" min="0" max="10000000" inputmode="numeric" value="'+esc(item.unitPrice)+'">'+
        '<small data-price-label></small></label><p class="meta" data-line-total>Montant · '+priceLabel(I.entryAmount(kind,item))+'</p></div>':"")+
      (kind==="in"&&pcMode?'<div class="unit-price pair"><label>Unités abîmées<input name="damaged" type="number" min="0" max="1000000" inputmode="numeric" value="'+esc(item.damaged)+'"></label>'+
        '<label>Montant payé, si le prix unitaire est inconnu (Ar)<input name="cost" type="number" min="0" max="10000000000000" inputmode="numeric" value="'+esc(item.unitPrice===undefined?item.cost:undefined)+'"></label></div>':"")+'</div>';
  }
  const movementInputs=form=>[...form.querySelectorAll(".movement-line")].map(row=>({
    id:row.querySelector("select").value,qty:row.querySelector('[name="qty"]').value,
    unitPrice:row.querySelector('[name="unit-price"]')?.value,damaged:row.querySelector('[name="damaged"]')?.value,
    cost:row.querySelector('[name="cost"]')?.value,
  }));
  function movementForm(kind,editing=null) {
    const responsible=editing?.person||state.active.person;
    const people=editing?[I.owner,...activePeople(),...(!I.member(state,responsible.id)?[responsible]:[])]:I.crew(state);
    const items=editing?.lines||editing?.rows||[];
    const rows=editing?items.flatMap(item=>I.rawParts(item).map(part=>line(kind,{...part,id:item.id,qty:part.qty??item.count},false))):[line(kind)];
    return '<form class="panel form" data-form="'+(editing?"edit-movement":kind)+'" data-kind="'+kind+'">'+error+
      (editing?'<label>Date du mouvement<input name="sheet-date" type="date" value="'+esc(I.logDay(editing))+'" required></label>':"")+
      '<label>Enregistré par<select name="person" required>'+personOptions(people,responsible.id)+'</select></label>'+
      '<div id="lines" class="stack">'+rows.join("")+'</div><div>'+button("Ajouter une ligne","add-line")+'</div>'+
      (pcMode&&kind!=="inventory"?'<strong data-movement-total>Total du mouvement · '+priceLabel(editing?items.reduce((sum,item)=>sum+I.amountSummary(kind,item).amount,0):undefined)+'</strong>':"")+
      (kind==="inventory"?"":'<label>'+(kind==="in"?"Grossiste ou note":"Motif ou note")+' (facultatif)<input name="detail" maxlength="140" value="'+esc(editing?.detail)+'"></label>')+
      save(editing?"Enregistrer la correction":"Enregistrer le mouvement",editing?"history":"home")+'</form>';
  }
  function updateMoney(form) {
    const total=form?.querySelector("[data-movement-total]");
    if (!total) return;
    let sum=0, priced=0;
    for (const row of form.querySelectorAll(".movement-line,.scan-line")) {
      const value=name=>row.querySelector('[name="'+name+'"]')?.value||"";
      const unit=value("unit-price"),qty=value("qty"),cost=value("cost");
      const amount=qty!==""&&unit!==""?Number(qty)*Number(unit):cost!==""?Number(cost):null;
      const output=row.querySelector("[data-line-total],.scan-amount");
      if (output) output.textContent="Montant · "+priceLabel(amount);
      if (amount!==null&&row.querySelector('[name="use"]')?.checked!==false) {sum+=amount;priced++;}
    }
    total.textContent=(form.dataset.form==="scan"?"Total des lignes cochées":"Total du mouvement")+" · "+priceLabel(priced?sum:null);
  }
  function editMovement() {
    const entry=state.logs[args.index];
    if (!entry||entry.kind==="handoff") return history();
    return '<section class="stack">'+back("history")+head("Modifier le mouvement",label[entry.kind])+
      movementForm(entry.kind,entry)+'</section>';
  }
  function movement(kind) {
    const title = kind==="in"?"Entrée de marchandises":"Sortie de marchandises";
    let form;
    if (!state.active) form='<div class="panel stack"><p class="empty">Ouvrez un service avant d’enregistrer le mouvement.</p>'+action("Ouvrir le service","opening","primary")+'</div>';
    else if (!state.products.length) form='<div class="panel stack"><p class="empty">Ajoutez d’abord les articles dans le stock.</p>'+action("Ajouter un article","product","primary")+'</div>';
    else form=movementForm(kind);
    const scan=kind==="out" && (pcMode || state.active && state.products.length)?
      '<section class="panel stack"><h2>Fiche de ventes</h2><div class="buttons">'+
      (desktop?"":button("Scanner une fiche de ventes","sale-camera","primary"))+
      button("Choisir une photo de vente","sale-gallery",desktop?"primary":"")+'</div></section>':
      kind==="in"&&pcMode?'<section class="panel stack"><h2>Fiche d’entrée</h2>'+
      '<div>'+button("Choisir une photo d’entrée","in-gallery","primary")+'</div></section>':"";
    return '<section class="stack">'+back("home")+head(title)+scan+form+'</section>';
  }
  function photoTiles(photos,remove=false) {
    return '<div class="thumbs">'+photos.map((photo,i)=>'<div class="thumb"><button type="button" data-photo="'+esc(photo)+'" aria-label="Agrandir la photo '+(i+1)+
      '"><img src="/photos/'+esc(photo)+'.jpg" alt="Fiche d’inventaire '+(i+1)+'"></button>'+
      (remove?'<button type="button" class="btn quiet" data-rescan="'+esc(photo)+'">Relire</button>'+
        '<button type="button" class="btn quiet" data-remove-photo="'+esc(photo)+'">Retirer</button>':"")+'</div>').join("")+'</div>';
  }
  function handoffPage() {
    if (!state.active) return opening();
    const at=Date.now();
    const next = I.candidates(state,at).filter(p=>p.id!==state.active.person.id || !I.sameShift(at,state.active.at));
    const products=[...sortedProducts(),...(draft.newProducts||[]).map(p=>({...p,stock:0}))];
    const countInputs=products.map(p=>'<label class="count"><span>'+esc(p.name)+'</span><strong>'+p.stock+'</strong><input type="number" inputmode="numeric" min="0" max="1000000" name="count-'+
      p.id+'" aria-label="Quantité comptée pour '+esc(p.name)+'" value="'+esc(draft.counts?.[p.id])+'"></label>').join("");
    return '<section class="stack">'+back("home")+head("Passation","Service sortant · "+state.active.person.name)+
      '<form class="form" data-form="handoff">'+error+
      '<div class="panel stack"><label>Qui prend le relais ?<select name="next" required>'+personOptions(next,draft.next||"")+'</select></label>'+
      (next.length?"":'<p class="muted">Ajoutez un employé de l’équipe prévue pour ce créneau.</p>'+action("Gérer l’équipe","team"))+
      '<label>Note (facultatif)<textarea name="note" maxlength="320">'+esc(draft.note)+'</textarea></label></div>'+
      '<div class="panel stack"><h2>Photo de la fiche</h2><p class="muted">Photographiez la fiche à plat. La lecture démarre dès que la photo est ajoutée.</p>'+
      '<div class="buttons">'+(desktop?"":button("Prendre une photo","camera","primary"))+button("Choisir une photo","gallery",desktop?"primary":"")+'</div>'+
      '<div id="draft-photos">'+photoTiles(draft.photos,true)+'</div></div>'+
      (countInputs?'<details class="panel" open><summary><strong>Quantités comptées</strong></summary><p class="muted section-head">Une quantité saisie devient le nouveau stock. Laissez le champ vide si l’article est seulement sur la photo.</p>'+
        '<div class="count count-head"><span>Article</span><span>Attendu</span><span>Compté</span></div>'+countInputs+'</details>':"")+
      save("Valider la passation","home")+'</form></section>';
  }
  function scanProducts() {
    return [...sortedProducts(),...(scanReview?.mode==="handoff"?draft.newProducts||[]:[])];
  }
  const scanTarget = () => scanReview?.receipt?"inbox":({handoff:"handoff",sale:"out",in:"in"})[scanReview?.mode]||"stock";
  const selling = () => scanReview?.mode==="sale";
  const entering = () => scanReview?.mode==="in";
  function prepareScan(result) {
    if (!pcMode) return result;
    const products=scanProducts();
    const items=result.items.map(item=>{
      const name=(item.raw||item.name||"").trim().slice(0,80);
      const key=I.articleKey(name);
      const exact=products.filter(product=>I.articleKey(product.name)===key);
      const withoutPack=I.articleKey(name.replace(/\s*\(\d+\)\s*$/,""));
      const packs=key!==withoutPack?products.filter(product=>I.articleKey(product.name)===withoutPack):[];
      const sized=key.length>=3 && item.unitPrice ? products.filter(product=>
        product.retail===Number(item.unitPrice) && /^\d+(?:cl|ml|l)?$/.test(I.articleKey(product.name).slice(key.length)) &&
        I.articleKey(product.name).startsWith(key)) : [];
      const matches=exact.length?exact:packs.length?packs:sized;
      const product=matches.length===1?matches[0]:null;
      const close=Boolean(item.id&&!product);
      const automatic=Boolean(item.auto && !item.duplicate && matches.length<2 && !close &&
        item.qty!=="" && (product||key.length>=2&&/\p{L}/u.test(name)));
      return {...item,id:product?.id||"",name:product?.name||name,reliable:automatic,
        include:automatic||Boolean(product && item.include),auto:automatic};
    });
    const duplicates=new Map();
    for (const item of items) {
      const key=item.id||I.articleKey(item.name);
      if (key) duplicates.set(key,(duplicates.get(key)||0)+1);
    }
    for (const item of items) if (duplicates.get(item.id||I.articleKey(item.name))>1) {
      item.include=false; item.reliable=false; item.auto=false; item.duplicate=true;
    }
    return {...result,items};
  }
  function scanLine(item={}) {
    const selected=item.id||"";
    const sale=selling();
    const amount=item.qty==="" || item.unitPrice==="" ? NaN : Number(item.qty)*Number(item.unitPrice);
    return '<div class="scan-line"><label class="scan-pick"><input type="checkbox" name="use" '+(item.include?"checked":"")+
      '><span>'+esc(item.raw||"Article à saisir")+
      ((sale||entering()) && item.unitPrice?' · '+ariary(Number(item.unitPrice))+'/unité':"")+
      (item.duplicate?' <small>Article répété · lignes sélectionnées cumulées</small>':item.reliable?'':' <small>À vérifier</small>')+'</span></label>'+
      '<div class="scan-fields"><label>Article<select name="catalog">'+option("",sale&&!pcMode?"Choisir dans le stock":"Nouvel article",selected)+
      scanProducts().map(p=>option(p.id,p.name,selected)).join("")+'</select></label>'+
      '<label>'+(sale?"Quantité vendue":"Quantité")+'<input name="qty" type="number" min="'+(sale?1:0)+'" max="1000000" inputmode="numeric" value="'+esc(item.qty)+'"></label></div>'+
      (sale||entering()?'<div class="pair"><label>Prix unitaire (Ar)<input name="unit-price" type="number" min="0" max="10000000" inputmode="numeric" value="'+esc(item.unitPrice)+'"></label>'+
        '<p class="muted scan-amount">Montant · '+(Number.isFinite(amount)?ariary(amount):"—")+'</p></div>':"")+
      (!sale||pcMode?'<label class="scan-name" '+(selected?"hidden":"")+'>Nom du nouvel article<input name="new-name" maxlength="80" value="'+esc(selected?"":item.name)+'"></label>':"")+'</div>';
  }
  function scanPage() {
    const scan=scanReview;
    if (!scan) return stock();
    const card='<div class="panel stack"><h2>Fiche photographiée</h2>'+
      (selling()?'<p class="muted">Les quantités manuscrites validées seront déduites du stock. Les prix servent à calculer les montants.</p>':
        scan.mode==="handoff"?'<p class="muted">Corrigez les quantités lues, puis appliquez-les au brouillon de passation.</p>':
        '<p class="muted">Vérifiez les quantités lues. Les lignes sélectionnées seront enregistrées avec la photo.</p>')+
      '<div class="scan-preview"><img class="scan-image" id="scan-image" src="/photos/'+esc(scan.photo)+'.jpg" alt="Fiche inventaire. Touchez la colonne des quantités pour la sélectionner.">'+
      (!scan.cropping?(scan.result?.items||[]).filter(item=>item.point && item.qty!=="").map(item=>{
        const crop=scan.crop||{left:0,top:0,right:1,bottom:1};
        const u=item.point.x,v=item.point.y, h=scan.raw?.transform;
        const scale=h?1+h[6]*u+h[7]*v:1;
        const x=h?(h[0]+h[1]*u+h[2]*v)/scale:crop.left+u*(crop.right-crop.left);
        const y=h?(h[3]+h[4]*u+h[5]*v)/scale:crop.top+v*(crop.bottom-crop.top);
        if (x<0||x>1||y<0||y>1||!Number.isFinite(x+y)) return "";
        return '<span class="photo-reading'+(item.reliable?'':' uncertain')+'" data-reading-x="'+x+'" data-reading-y="'+y+'" aria-hidden="true">'+esc(item.qty)+'</span>';
      }).join(""):"")+'</div>'+
      (!scan.loading?'<div class="buttons">'+button(scan.cropping?"Annuler le recadrage":"Recadrer la fiche","scan-crop")+
        (scan.crop?button("Relire la photo entière","scan-full"):"")+'</div>':"")+
      (scan.cropping?'<p class="meta">Touchez '+(scan.corner?"le coin inférieur droit":"le coin supérieur gauche")+' du tableau.</p>':"")+
      (!scan.loading && scan.result?.columns?.length?
        '<p class="muted">'+(scan.raw.transform?"Choisissez la colonne des quantités ci-dessous.":"Touchez la colonne des quantités sur la photo ou choisissez-la ci-dessous.")+'</p>'+
        '<label>Colonne des quantités<select id="scan-column">'+option("","Choix automatique",scan.chosen===null?"":"none")+
        (scan.result?.columns||[]).map((col,i)=>option(String(col.x),"Colonne "+(i+1)+" · "+col.count+" lignes",scan.chosen===col.x?String(col.x):"none")).join("")+
        '</select></label>':'')+'</div>';
    if (scan.detectedSales) return '<section class="stack">'+back(scanTarget())+head("Fiche de ventes détectée")+card+
      '<div class="panel stack"><p>'+esc(scan.message)+'</p><div class="buttons">'+button("Lire comme fiche de ventes","scan-as-sales","primary")+
        (entering()?button("Confirmer le type entrée","scan-keep-entry"):"")+'</div></div></section>';
    const staff=pcMode?[I.owner,...activePeople()]:I.crew(state);
    const formOptions=(pcMode&&scan.mode!=="handoff"?'<label>Date de la fiche<input name="sheet-date" type="date" value="'+esc(scan.date)+'" required></label>':"")+
      (selling()||entering()||scan.revision?'<label>Enregistré par<select name="seller" required>'+
        personOptions(scan.revision&&!staff.some(p=>p.id===scan.revision.entry.person.id)?[...staff,scan.revision.entry.person]:staff,
          scan.revision?.entry.person.id||state.active?.person.id||(pcMode?"owner":""))+'</select></label>':"");
    return '<section class="stack">'+back(scanTarget())+head(selling()?"Lire la fiche de ventes":entering()?"Lire la fiche d’entrée":"Lire la fiche d’inventaire",
      scan.receipt?"Prise sur le téléphone · "+fmt.format(scan.receipt.capturedAt):"")+card+
      (scan.loading?'<div class="panel"><p id="scan-progress" role="status">Lecture de la fiche sur cet appareil…</p></div>':
        (pcMode&&scan.mode!=="handoff"?'<div class="buttons" aria-label="Type de fiche">'+
          [["in","Entrée"],["sale","Sortie"],["stock","Comptage"]].map(([key,label])=>
            button(label,"read-as-"+key,key===scan.mode?"primary":"")).join("")+'</div>':"")+
        '<form class="panel form" data-form="scan">'+error+
        (scan.revision?'<p class="meta">Corriger le mouvement existant. Les lignes cochées remplaceront ses anciennes lignes.</p>':"")+
        (scan.message?'<p class="panel warning">'+esc(scan.message)+'</p>':"")+
        formOptions+
        '<div id="scan-lines">'+(scan.result?.items||[]).map(scanLine).join("")+'</div>'+
        (pcMode&&(selling()||entering())?'<strong data-movement-total>Total des lignes cochées · —</strong>':"")+
        '<div class="buttons">'+button("+ Ajouter une ligne","scan-add")+
        (scan.error?button("Relancer la lecture","scan-retry"):"")+'</div>'+
        (scan.raw?.rawText?'<details class="scan-transcript"><summary>Voir le texte lu sur la photo</summary><pre>'+
          esc(scan.raw.rawText)+'</pre></details>':"")+
        save(scan.revision?"Enregistrer la correction":selling()?"Enregistrer les ventes":entering()?"Enregistrer les entrées":
          scan.mode==="handoff"?"Appliquer les quantités":"Enregistrer le comptage",scanTarget())+'</form>')+'</section>';
  }
  function chooseColumn(value) {
    if (!scanReview?.raw || scanReview.loading || scanReview.detectedSales) return;
    scanReview.chosen=value;
    scanReview.result=prepareScan((selling()?Scan.salesProposals:Scan.proposals)(scanReview.raw,scanProducts(),value));
    scanReview.message=scanReview.result.items.length ? scanReview.result.reason :
      "Aucun nombre lisible dans cette colonne. Essayez une autre colonne ou saisissez les quantités manuellement.";
    render();
  }
  function buildScanRows(form) {
    const created=new Map();
    const products=scanProducts();
    return [...form.querySelectorAll(".scan-line")].filter(row=>row.querySelector('[name="use"]').checked).map(row=>{
      const picked=row.querySelector('[name="catalog"]').value;
      const name=(row.querySelector('[name="new-name"]')?.value||"").trim().normalize("NFC");
      const matches=name?products.filter(item=>I.articleKey(item.name)===I.articleKey(name)):[];
      const p=products.find(item=>item.id===picked) || (matches.length===1?matches[0]:null);
      if (!p && matches.length>1) throw new Error("Choisissez l’article correspondant dans le stock.");
      if (selling() && !pcMode && !p) throw new Error("Associez chaque vente à un article du stock.");
      if (!p && !name) throw new Error("Saisissez le nom des nouveaux articles sélectionnés.");
      const key=p?.id||I.articleKey(name);
      if (!key) throw new Error("Saisissez un nom d’article valide.");
      if (!p&&!created.has(key)) created.set(key,{id:id(),name});
      const product=p||created.get(key);
      return {id:product.id,name:product.name,isNew:!p,qty:I.quantity(row.querySelector('[name="qty"]').value,selling()||entering()?1:0),
        unitPrice:row.querySelector('[name="unit-price"]')?.value};
    });
  }
  function recordPcSheet(scan,rows,date,personId) {
    if (!I.validDay(date)) throw new Error("Choisissez une date valide pour la fiche.");
    const {photo,receipt}=scan;
    const at=receipt?.capturedAt||Date.now();
    const fingerprint=receipt?.hash||scan.raw?.fingerprint;
    return commit(next=>{
      if (!scan.revision&&receipt&&next.resetAt&&Math.min(receipt.capturedAt,receipt.receivedAt||receipt.capturedAt)<=next.resetAt)
        throw new Error("Cette fiche est antérieure à la remise à zéro.");
      if (!scan.revision && next.logs.some(entry=>entry.photos?.includes(photo)||(fingerprint&&entry.fingerprint===fingerprint))) {
        throw new Error("Cette photo figure déjà dans le registre.");
      }
      const sale=scan.mode==="sale";
      const kind=sale?"out":scan.mode==="in"?"in":"inventory";
      if (kind!=="inventory"||scan.revision) {
        for (const row of rows) if (row.isNew&&!next.products.some(product=>product.id===row.id)) {
          const product={id:row.id,name:row.name,stock:0};
          if (sale && row.unitPrice!==""&&row.unitPrice!==undefined) product.retail=Number(row.unitPrice);
          if (kind==="in" && row.unitPrice!==""&&row.unitPrice!==undefined) product.purchase=Number(row.unitPrice);
          next.products.push(product);
        }
      }
      if (scan.revision) {
        const {index,entry}=scan.revision;
        const current=next.logs[index];
        if (!current||current.at!==entry.at||current.editedAt!==entry.editedAt||current.kind!==entry.kind)
          throw new Error("Le registre a changé. Rouvrez cette fiche.");
        I.replaceEntry(next,index,{personId,kind,lines:rows,detail:entry.kind===kind?entry.detail||"":
          (sale?"Fiche de ventes":"Fiche d’entrée"),sheetDate:date},Date.now());
        return;
      }
      if (kind!=="inventory") {
        I.move(next,{personId,kind,lines:rows,detail:sale?"Fiche de ventes":"Fiche d’entrée",photo,fingerprint,sheetDate:date},at);
      } else {
        I.inventory(next,photo,rows,at,date);
      }
      const entry=next.logs.at(-1);
      if (receipt) entry.receiptId=receipt.id;
      if (fingerprint) entry.fingerprint=fingerprint;
    });
  }
  async function applyScan(form,at) {
    if (scanReview.detectedSales) throw new Error("Ouvrez cette photo comme fiche de ventes pour garder le comptage séparé.");
    const rows=buildScanRows(form);
    if (!rows.length) throw new Error("Cochez au moins une ligne à reprendre.");
    const receipt=scanReview.receipt;
    if (pcMode && scanReview.mode!=="handoff") {
      const data=new FormData(form);
      await recordPcSheet(scanReview,rows,data.get("sheet-date"),data.get("seller"));
      scanReview=null;
      go(receipt?"inbox":"history");
      return announce("Fiche enregistrée. Le stock et le tableau de bord sont à jour.");
    }
    if (receipt) {
      if (state.logs.some(entry=>entry.receiptId===receipt.id)) throw new Error("Cette fiche est déjà enregistrée.");
      at=receipt.capturedAt;
    }
    if (selling()) {
      const {photo,raw}=scanReview;
      await commit(next=>{
        I.move(next,{personId:new FormData(form).get("seller"),kind:"out",lines:rows,
          detail:"Fiche de ventes",photo,fingerprint:raw?.fingerprint||receipt?.hash},at);
        if (receipt) next.logs.at(-1).receiptId=receipt.id;
      });
      scanReview=null;
      go(receipt?"inbox":"history");
      announce("Ventes et photo enregistrées. Le stock a été mis à jour.");
    } else if (scanReview.mode==="handoff") {
      if (!state.active || !draft.photos.includes(scanReview.photo)) throw new Error("Cette photo ne fait plus partie de la passation.");
      draft.newProducts ||= [];
      draft.counts ||= {};
      const counts=new Map();
      for (const row of rows) {
        if (row.isNew&&!draft.newProducts.some(product=>product.id===row.id)) draft.newProducts.push({id:row.id,name:row.name});
        counts.set(row.id,(counts.get(row.id)||0)+row.qty);
      }
      for (const [id,qty] of counts) draft.counts[id]=String(qty);
      saveDraft();
      scanReview=null;
      go("handoff");
      announce(rows.length+" quantité(s) reprises. Validez la passation une fois les comptages vérifiés.");
    } else {
      const photo=scanReview.photo;
      await commit(next=>{
        I.inventory(next,photo,rows,at);
        if (receipt) next.logs.at(-1).receiptId=receipt.id;
      });
      scanReview=null;
      go(receipt?"inbox":"stock");
      announce("Comptage et photo enregistrés.");
    }
  }
  async function readPhoto(photo,mode,crop=null,receipt=null,automatic=false,background=false,revision=null) {
    if (scanBusy) return;
    if (receipt) openedReceipts.add(receipt.id);
    const date=scanReview?.photo===photo?scanReview.date:revision?I.logDay(revision.entry):I.shift(receipt?.capturedAt||Date.now()).day;
    const scan=scanReview={photo,mode,crop,receipt,date,revision,
      loading:true,raw:null,chosen:null,result:null};
    scanBusy=true;
    if (!background) go("scan");
    else if (page==="inbox") render();
    try {
      if (!crop && receipt?.ocr && mode===receipt.mode) {
        try { scan.raw=Scan.fromNative(receipt.ocr,mode); } catch (_) {}
      }
      const reader=mode==="sale"?Scan.salesProposals:Scan.proposals;
      if (!scan.raw?.words.length || (pcMode&&reader(scan.raw,[]).items.filter(item=>item.qty!=="").length<3)) {
        try {
          scan.raw=await Scan.recognize(photo,crop,value=>{
            const progress=document.getElementById("scan-progress");
            if (progress) progress.textContent="Lecture de la fiche… "+Math.round(value*100)+" %";
          },mode);
        } catch (error) { if (!scan.raw?.words.length) throw error; }
      }
      scan.detectedSales=mode!=="sale" && (mode!=="in"?Scan.looksLikeSales(scan.raw):Boolean(Scan.salesHeading?.(scan.raw)));
      scan.result=scan.detectedSales?{items:[],columns:[]}:prepareScan((mode==="sale"?Scan.salesProposals:Scan.proposals)(scan.raw,scanProducts()));
      scan.message=scan.detectedSales?"Cette photo ressemble à une fiche de ventes. Ouvrez-la en sortie pour déduire les quantités vendues.":
        (scan.result.items.length?scan.result.items.length+" ligne(s) repérée(s). ":"")+ (scan.result.reason||"");
      if (automatic && scan.detectedSales && mode!=="in") {
        scanBusy=false;
        return readPhoto(photo,"sale",crop,receipt,true,background);
      }
      if (automatic && pcMode && preferences.receiptMode==="auto" && mode!=="handoff" && !pcInbox.some(item=>item.id===receipt?.id&&item.reviewedAt) &&
          scan.result.items.length && scan.result.items.every(item=>item.auto)) {
        const rows=scan.result.items.map(item=>({id:item.id||id(),name:item.name,isNew:!item.id,qty:item.qty,unitPrice:item.unitPrice}));
        const ids=new Set(rows.map(row=>row.id));
        const laterCount=mode==="stock"&&receipt&&state.logs.some(entry=>entry.at>receipt.capturedAt&&
          (entry.lines||entry.rows||[]).some(row=>ids.has(row.id)));
        if (!laterCount) {
          try {
            await recordPcSheet(scan,rows,scan.date);
            scanReview=null;
            scanBusy=false;
            if (!background) go(receipt?"inbox":"history");
            else if (["dashboard","workbook","stock","history","inbox"].includes(page)) render();
            return announce(rows.length+" article(s) enregistrés automatiquement · "+scan.date);
          } catch (error) { scan.message=error.message; }
        } else scan.message="Des mouvements plus récents existent pour ces articles. Vérifiez le comptage avant de l’appliquer.";
      }
      if (mode==="handoff" && draft.photos.includes(photo)) {
        draft.counts ||= {};
        let filled=0;
        for (const row of scan.result.items) if (row.reliable && !draft.counts[row.id]) {
          draft.counts[row.id]=row.qty;
          filled++;
        }
        saveDraft();
        if (filled) scan.message=(scan.message?scan.message+" ":"")+filled+" quantité(s) préremplies. Vérifiez les valeurs lues.";
      }
    } catch (error) {
      scan.error=true;
      scan.message=typeof error?.message==="string" && /\[OCR-[^\]]+\]/.test(error.message)?error.message:
        "La lecture automatique n’a pas abouti. Vous pouvez reprendre une photo ou saisir les lignes ici.";
    } finally {
      scan.loading=false;
      if (scanReview===null || scan===scanReview) {
        scanBusy=false;
        if (background && scan===scanReview) {
          if (receipt) {
            if (receiptReviews.size>=30) receiptReviews.delete(receiptReviews.keys().next().value);
            receiptReviews.set(receipt.id,scan);
          }
          scanReview=null;
          if (page==="inbox") render();
          if (page==="inbox") announce("Une fiche reçue est à vérifier.");
        } else if (page==="scan" && scan===scanReview) render();
        if (receipt && page!=="scan") queueMicrotask(refreshPc);
      }
    }
  }
  function history() {
    const all = new Map([[I.owner.id,I.owner.name]]);
    for (const p of state.people) all.set(p.id,p.name);
    const matches=state.logs.map((entry,index)=>({entry,index})).reverse().filter(({entry})=>
      (!filter.person||entry.person.id===filter.person||entry.next?.id===filter.person)&&
      (!filter.kind||entry.kind===filter.kind)&&(!filter.date||I.logDay(entry)===filter.date));
    return '<div class="stack">'+head("Registre","Entrées, sorties et fiches de passation.")+'<section class="panel stack">'+
      '<div class="filters"><label>Employé<select id="filter-person">'+option("","Tous",filter.person)+
      [...all].map(([id,name])=>option(id,name,filter.person)).join("")+'</select></label>'+
      '<label>Type<select id="filter-kind">'+option("","Tous",filter.kind)+Object.entries(label).map(([kind,name])=>option(kind,name,filter.kind)).join("")+
      '</select></label></div><label>Date (facultatif)<input type="date" id="filter-date" value="'+esc(filter.date)+'"></label></section>'+
      '<section class="panel">'+logList(matches,pcMode)+'</section></div>';
  }
  function details() {
    const e=state.logs[args.index];
    const returnPage=args.returnPage||"history";
    const missing=e.missingPhotos?.length?'<p class="meta">'+e.missingPhotos.length+' photo(s) indisponible(s) dans la sauvegarde.</p>':"";
    const edit=pcMode&&e.kind!=="handoff"?'<div>'+button("Modifier le mouvement","edit-current","primary")+'</div>':"";
    const breakdown=line=>!line.parts?"":'<details><summary>'+line.parts.length+' lignes regroupées</summary>'+
      sheetTable(e.kind==="inventory"?["Quantité comptée"]:["Quantité","Prix unitaire","Montant"],
        line.parts.map(part=>e.kind==="inventory"?[fmtCount(part.qty)]:[fmtCount(part.qty),priceLabel(part.unitPrice),
          priceLabel(I.entryAmount(e.kind,part))]))+'</details>';
    if (e.kind==="inventory") {
      return '<div class="stack">'+back(returnPage)+head(label.inventory,e.sheetDate||fmt.format(e.at))+edit+
        '<section class="panel stack"><h2>'+esc(e.person.name)+'</h2>'+photoTiles(e.photos)+missing+'</section>'+
        '<section class="panel stack"><h2>Quantités enregistrées</h2>'+e.rows.map(r=>'<div class="row"><div class="row-copy"><strong>'+
          esc(r.name)+'</strong><span class="muted">Stock précédent · '+r.expected+'</span>'+breakdown(r)+'</div><strong class="number">'+r.count+'</strong></div>').join("")+'</section></div>';
    }
    const isHandoff=e.kind==="handoff";
    const total=isHandoff?0:e.lines.reduce((sum,line)=>sum+I.amountSummary(e.kind,line).amount,0);
    return '<div class="stack">'+back(returnPage)+head(label[e.kind],e.sheetDate||fmt.format(e.at))+edit+missing+
      '<section class="panel stack">'+(isHandoff?
        '<div><span class="muted">Responsable sortant</span><h2>'+esc(e.person.name)+'</h2><p class="muted">Service ouvert le '+esc(fmt.format(e.startAt))+'</p></div>'+
        '<div><span class="muted">Responsable entrant</span><h2>'+esc(e.next.name)+'</h2></div>':
        '<div><span class="muted">Enregistré par</span><h2>'+esc(e.person.name)+'</h2></div>')+
      ((isHandoff?e.note:e.detail)?'<p>'+esc(isHandoff?e.note:e.detail)+'</p>':"")+'</section>'+
      (isHandoff?'<section class="panel stack"><h2>Photos de la fiche</h2>'+photoTiles(e.photos)+'</section>'+
        '<section class="panel stack"><h2>Inventaire du service</h2><div class="table-wrap"><table><thead><tr>'+
        '<th scope="col">Article</th><th scope="col">Départ</th><th scope="col">Entrées</th><th scope="col">Sorties</th><th scope="col">Ajust.</th><th scope="col">Attendu</th><th scope="col">Compté</th><th scope="col">Écart</th></tr></thead><tbody>'+
        e.rows.map(r=>'<tr><td>'+esc(r.name)+'</td><td>'+r.opening+'</td><td>'+r.in+'</td><td>'+r.out+'</td><td>'+(r.adjustment||0)+'</td><td>'+r.expected+'</td><td>'+
          (r.count??"—")+'</td><td class="'+(r.delta<0?"neg":r.delta>0?"pos":"")+'">'+(r.delta>0?"+":"")+(r.delta??"—")+'</td></tr>').join("")+
        '</tbody></table></div></section>':(e.photos?.length?'<section class="panel stack"><h2>Photo de la fiche</h2>'+photoTiles(e.photos)+'</section>':"")+
        '<section class="panel stack"><h2>Articles</h2><div>'+e.lines.map(r=>'<div class="row"><div class="row-copy"><strong>'+
          esc(r.name)+'</strong><span class="muted">'+r.after+' en stock après mouvement</span>'+
          '<span class="muted">'+(r.parts?"Total · "+lineTotal(e.kind,r):r.unitPrice===undefined?
            "Montant · "+lineTotal(e.kind,r):unitLabel(r)+" × "+r.qty+" = "+lineTotal(e.kind,r))+'</span>'+breakdown(r)+
          '</div><strong class="number">'+(e.kind==="in"?"+":"−")+r.qty+'</strong></div>').join("")+'</div>'+
          (e.lines.some(line=>I.amountSummary(e.kind,line).priced)?'<strong>'+(e.kind==="out"?"Montant des ventes":"Total des achats")+
            ' · '+ariary(total)+(e.lines.some(line=>I.amountSummary(e.kind,line).unpriced)?" · partiel":"")+'</strong>':"")+
          '</section>')+'</div>';
  }
  function render() {
    if (cameraMode) { document.getElementById("nav").hidden=true; main.innerHTML=phonePanel(); return; }
    if (loadingError) {
      main.innerHTML = head("Données indisponibles","Impossible d’ouvrir le registre sur cet appareil.")+
        '<p class="panel warning">Fermez et relancez l’application. Les données n’ont pas été écrasées.</p>';
      return;
    }
    const screens={home,stock,team,planning,planEdit,history,opening,handoff:handoffPage,product:productPage,person:personPage,
      details,editMovement,scan:scanPage,inbox,pcSetup,workbook,dashboard,settings,security,in:()=>movement("in"),out:()=>movement("out")};
    const section={product:"stock",person:"team",planEdit:"planning",details:"history",editMovement:"history",dashboard:"home",security:"settings",
      scan:scanTarget(),in:"stock",out:"stock",opening:"home",handoff:"home"}[page]||page;
    const sections={home:"Accueil",stock:"Stock",team:"Équipe",planning:"Planning",history:"Registre",inbox:"Fiches reçues",pcSetup:"Liaison",workbook:"Classeur",settings:"Paramètres"};
    const area=section==="in"||section==="out"?"stock":section==="handoff"?"home":section;
    const trail=pcMode&&sections[area]?'<p class="current-section" aria-label="Onglet actif">'+esc(sections[area])+'</p>':"";
    document.body?.classList.toggle("compact-tables",pcMode&&preferences.density==="compact");
    main.innerHTML = trail+screens[page]();
    updateMoney(main.querySelector?.("form"));
    if (page==="scan" && typeof main.querySelectorAll==="function") {
      for (const reading of main.querySelectorAll(".photo-reading")) {
        reading.style.left=(Number(reading.dataset.readingX)*100)+"%";
        reading.style.top=(Number(reading.dataset.readingY)*100)+"%";
      }
    }
    document.querySelectorAll("#nav button").forEach(b=>{
      if (b.dataset.go===area) b.setAttribute("aria-current","page");
      else b.removeAttribute("aria-current");
    });
  }
  function updateDraft(form) {
    const data=new FormData(form);
    draft.next=data.get("next"); draft.note=data.get("note");
    draft.counts=Object.fromEntries([...data].filter(([key])=>key.startsWith("count-")).map(([key,value])=>[key.slice(6),value]));
    saveDraft();
  }
  function formError(message) {
    const element = (page==="settings"?main.querySelector('[data-form="preferences"] .err'):null)||main.querySelector(".err");
    if (element) { element.textContent = message; element.scrollIntoView({block:"nearest"}); }
    else announce(message);
  }
  document.addEventListener("submit",async event=>{
    event.preventDefault();
    const form=event.target;
    if (savingForms.has(form)) return;
    savingForms.add(form);
    const submit=form.querySelector?.('button[type="submit"]');
    if (submit) submit.disabled=true;
    try {
      const type=form.dataset.form, data=Object.fromEntries(new FormData(form)), at=Date.now(), context=args;
      if (type==="protected-backup" && pcMode) {
        const mode=form.dataset.mode;
        const feedback=form.querySelector(".err");
        feedback.textContent="";
        if (mode==="save" && data.password!==data.confirmation) {
          feedback.textContent="Les deux phrases secrètes doivent être identiques.";
          return;
        }
        if (mode==="restore" && !confirm("Restaurer cette copie et remplacer le registre actif ?")) return;
        form.reset();
        try {
          await localWrites;
          const result=await Phone.protectedBackup(mode,data.password);
          if (result.error) feedback.textContent=result.error;
          else if (result.data) await window.backupResult(result.data);
          else if (result.message) announce(result.message);
        } catch (_) { feedback.textContent="Impossible de terminer l’opération."; }
        return;
      }
      if (type==="window-size" && pcMode) {
        const feedback=form.querySelector(".err");
        feedback.textContent="";
        try {
          if (!await Phone.setWindowMode(data.mode)) throw new Error("Taille indisponible");
          if (page==="settings") announce("Taille de fenêtre enregistrée sur ce PC.");
        } catch (_) { feedback.textContent="Impossible d’appliquer la taille de la fenêtre."; }
        return;
      }
      if (type==="preferences" && pcMode) {
        const next={...defaultPreferences};
        for (const key of Object.keys(next)) {
          if (typeof next[key]==="boolean") next[key]=data[key]==="on";
          else if (preferenceChoices[key].some(([value])=>value===data[key])) next[key]=data[key];
        }
        return savePreferences(next);
      }
      if (type==="pair-pc") {
        if (!Phone.pairPc(data.address)) throw new Error("Appairez d’abord le PC dans les paramètres Bluetooth.");
        render();
        return announce("Association confirmée. Connexion à Number One sur le PC…");
      }
      if (type==="recover-cloud") {
        if (!confirm("Récupérer ce registre et le rendre actif sur ce PC ?")) return;
        return linkAction(async()=>{
          const result=await Phone.pcFolder(data.key);
          if (result?.recovered) {
            state=I.validate(JSON.parse(Phone.load()));
            await refreshPc();
            announce("Le registre OneDrive est actif sur ce PC.");
          }
        });
      }
      if (type==="scan") return await applyScan(form,at);
      await commit(next=>{
        if (type==="plan") I.setPlan(next,context.day,context.team,data["staff-picker"]?
          new FormData(form).getAll("planned-person"):data.people.split(/\r?\n/));
        if (type==="opening") I.opening(next,data.person,at);
        if (type==="in"||type==="out") {
          I.move(next,{personId:data.person,kind:type,lines:movementInputs(form),detail:data.detail},at);
        }
        if (type==="edit-movement") {
          const entry=next.logs[context.index];
          if (!entry||entry.at!==context.entry.at||entry.editedAt!==context.entry.editedAt)
            throw new Error("Le registre a changé. Rouvrez le mouvement.");
          I.replaceEntry(next,context.index,{personId:data.person,kind:entry.kind,lines:movementInputs(form),
            detail:data.detail||"",sheetDate:data["sheet-date"]},at);
        }
        if (type==="handoff") {
          updateDraft(form);
          for (const product of draft.newProducts||[]) if (draft.counts[product.id] !== "") {
            if (next.products.some(p=>nameKey(p.name)===nameKey(product.name))) throw new Error("Le nom « "+product.name+" » est déjà utilisé.");
            next.products.push({...product,stock:0});
          }
          I.handoff(next,{nextId:data.next,photos:draft.photos,counts:draft.counts,note:data.note},at);
        }
        if (type==="product"||type==="person") {
          const name=data.name.trim().normalize("NFC");
          if (!name) throw new Error("Le nom est obligatoire.");
          const items=type==="product"?next.products:next.people;
          if (items.some(item=>!item.archived && item.id!==context.id && item.name.toLocaleLowerCase("fr")===name.toLocaleLowerCase("fr"))) throw new Error("Ce nom est déjà utilisé.");
          const existing=items.find(item=>item.id===context.id);
          if (type==="product") {
            const p=existing||{id:id(),name,stock:I.quantity(data.stock)};
            p.name=name;
            if (pcMode) {
              p.description=data.description.trim();
              p.notes=data.notes.trim();
            }
            if (pcMode) for (const key of ["retail","wholesale","purchase"]) {
              const raw=data[key];
              if (raw==="") { delete p[key]; continue; }
              if (!/^\d+$/.test(raw)||Number(raw)>10000000) throw new Error("Vérifiez les prix saisis.");
              p[key]=Number(raw);
            }
            if (!existing) items.push(p);
          } else if (existing) {
            if (next.active?.person.id===existing.id && existing.team!==data.team) throw new Error("Faites une passation avant de changer l’équipe du responsable.");
            Object.assign(existing,{name,team:data.team});
            if (next.active?.person.id===existing.id) next.active.person.name=name;
          } else {
            if (items.filter(item=>!item.archived).length>=10) throw new Error("L’équipe est limitée à dix employés actifs.");
            items.push({id:id(),name,team:data.team});
          }
        }
      });
      if (type==="handoff") { draft={photos:[]}; saveDraft(); }
      if (type==="edit-movement") { go("details",{index:context.index}); return announce("Mouvement corrigé. Stock et totaux recalculés."); }
      go({product:"stock",person:"team",plan:"planning"}[type]||"home");
      announce({handoff:"Passation enregistrée.",opening:"Service ouvert.",product:"Article enregistré.",person:"Employé enregistré.",plan:"Créneau enregistré."}[type]||"Mouvement enregistré.");
    } catch (error) { formError(error.message); }
    finally { savingForms.delete(form); if (submit) submit.disabled=false; }
  });
  function showPhoto(photo) {
    if (!/^[a-f0-9-]{36}$/.test(photo)) return;
    const view=document.createElement("section");
    view.className="viewer";
    view.setAttribute("aria-label","Photo de la fiche");
    view.innerHTML='<div class="viewer-head"><strong>Photo de la fiche</strong>'+button("Zoom","zoom","light")+button("Fermer","close-photo","light")+
      '</div><div class="photo-scroll"><img alt="Fiche d’inventaire" src="/photos/'+photo+'.jpg"></div>';
    document.body.append(view);
    view.querySelector('[data-action="close-photo"]').focus();
  }
  async function linkAction(work) {
    try { await work(); } catch (error) {
      announce(String(error.message||"La liaison n’est pas disponible.").replace(/^Error invoking remote method '[^']+': Error: /,""));
    }
  }
  function reread(mode,crop) {
    if (scanReview) readPhoto(scanReview.photo,mode,crop,scanReview.receipt,false,false,scanReview.revision);
  }
  document.addEventListener("click",async event=>{
    if (event.target.id==="scan-image" && scanReview && !scanReview.loading) {
      const image=event.target.getBoundingClientRect();
      const x=Math.max(0,Math.min(1,(event.clientX-image.left)/image.width));
      const y=Math.max(0,Math.min(1,(event.clientY-image.top)/image.height));
      if (scanReview.cropping) {
        if (!scanReview.corner) { scanReview.corner={x,y}; render(); return; }
        const left=Math.min(x,scanReview.corner.x), right=Math.max(x,scanReview.corner.x);
        const top=Math.min(y,scanReview.corner.y), bottom=Math.max(y,scanReview.corner.y);
        if (right-left<.12 || bottom-top<.12) return formError("Sélectionnez une zone plus grande.");
        reread(scanReview.mode,{left,right,top,bottom});
      } else {
        const crop=scanReview.crop||{left:0,right:1};
        if (!scanReview.raw?.transform && x>=crop.left && x<=crop.right) chooseColumn((x-crop.left)/(crop.right-crop.left));
      }
      return;
    }
    const b=event.target.closest("button");
    if (!b || loadingError&&!cameraMode) return;
    if (b.dataset.go) go(b.dataset.go);
    if (b.dataset.person) go("person",{id:b.dataset.person});
    if (b.dataset.product) go("product",{id:b.dataset.product});
    if (b.dataset.planDay) go("planEdit",{day:b.dataset.planDay,team:b.dataset.planTeam});
    if (b.dataset.pcReceipt) {
      const receipt=pcInbox.find(item=>item.id===b.dataset.pcReceipt);
      const prepared=receiptReviews.get(b.dataset.pcReceipt);
      if (receipt && scanBusy) announce("Une fiche est en cours de lecture. La fiche sélectionnée reste dans la liste.");
      else if (receipt && prepared) { scanReview=prepared; go("scan"); }
      else if (receipt) readPhoto(receipt.id,receipt.mode,null,receipt);
    }
    if (b.dataset.reexamine) {
      const receipt=pcInbox.find(item=>item.id===b.dataset.reexamine);
      if (scanBusy) return announce("Une lecture est déjà en cours. Réessayez une fois celle-ci terminée.");
      if (receipt) {
        const index=state.logs.findIndex(log=>log.receiptId===receipt.id||(receipt.hash&&log.fingerprint===receipt.hash));
        const entry=state.logs[index];
        const revision=entry&&entry.kind!=="handoff"?{index,entry}:null;
        const mode=revision?({out:"sale",in:"in",inventory:"stock"})[entry.kind]:receipt.mode;
        return readPhoto(receipt.id,mode,null,receipt,false,false,revision);
      }
    }
    if (b.dataset.reviewId) return linkAction(async()=>{
      await Phone.pcReview(b.dataset.reviewId,b.dataset.reviewStatus==="1");
      await refreshPc();
    });
    if (b.dataset.log!==undefined) go("details",{index:Number(b.dataset.log),returnPage:page==="inbox"?"inbox":"history"});
    if (b.dataset.editLog!==undefined) {
      const index=Number(b.dataset.editLog);
      go("editMovement",{index,entry:state.logs[index]});
    }
    if (b.dataset.photo) showPhoto(b.dataset.photo);
    if (b.dataset.rescan) readPhoto(b.dataset.rescan,"handoff");
    if (b.dataset.removePhoto) {
      draft.photos=draft.photos.filter(id=>id!==b.dataset.removePhoto);
      saveDraft();
      if (!state.logs.some(entry=>entry.photos?.includes(b.dataset.removePhoto))) Phone.discardPhoto(b.dataset.removePhoto);
      document.getElementById("draft-photos").innerHTML=photoTiles(draft.photos,true);
    }
    const a=b.dataset.action;
    if (a==="reset-preferences" && pcMode) {
      try { savePreferences({...defaultPreferences}); }
      catch (_) { formError("Impossible d’enregistrer les paramètres de ce PC."); }
      return;
    }
    if (a==="edit-current") go("editMovement",{index:args.index,entry:state.logs[args.index]});
    if (a==="directory-open"||a==="directory-change") {
      const change=a==="directory-change";
      if (!change||confirm("Choisir un dossier vide et y copier le registre ? Number One redémarrera.")) {
        return linkAction(async()=>{await localWrites;await Phone.storeDirectory(change);});
      }
    }
    if (a?.startsWith("wb-")) { workbookTab=a.slice(3); go("workbook"); }
    if (a==="enable-pc") linkAction(async()=>{ await Phone.pcEnable(); await refreshPc(); });
    if (a==="pc-bluetooth") linkAction(()=>Phone.pcBluetooth());
    if (a==="phone-pair-qr") Phone.scanPairing();
    if (["report-day","report-week","report-month"].includes(a)) {
      reportPeriod=a.slice(7);
      render();
    }
    if (a==="report-today"||a==="report-latest") {
      const movementDays=state.logs.filter(entry=>entry.kind==="in"||entry.kind==="out").map(I.logDay).sort();
      reportDate=a==="report-today"?I.shift(Date.now()).day:movementDays.at(-1)||I.shift(Date.now()).day;
      render();
    }
    if (a==="phone-bluetooth") Phone.bluetoothSettings();
    if (a==="phone-refresh") render();
    if (a==="phone-send-now") { Phone.sendPendingNow(); announce("Nouvelle tentative d’envoi des fiches."); }
    if (["reset-partial","reset-total"].includes(a)) {
      const total=a==="reset-total";
      const warning=total?"Vider les mouvements, le stock, les articles, les prix, les employés et le planning du registre actif ?":
        "Remettre toutes les quantités à zéro et retirer les mouvements du registre actif ?";
      if (resetPending || !confirm(warning+" Une sauvegarde sera créée si le registre contient déjà des données.")) return;
      resetPending=true;
      b.disabled=true;
      const reset=localWrites.then(async()=>{
        const result=await Phone.resetStock(total?"total":"partial");
        if (!result?.ok) throw new Error(result?.error||"La remise à zéro n’a pas abouti.");
        state=I.validate(JSON.parse(result.data));
        reportDate=null;
        planWeek=null;
        filter={person:"",date:"",kind:""};
        receiptReviews.clear();
        openedReceipts.clear();
        draft={photos:[]}; saveDraft(); go("stock");
        const backup=result.backedUp?" Sauvegarde créée dans le dossier du registre.":"";
        const missing=result.missingPhotos?" "+result.missingPhotos+" photo(s) déjà absente(s) n’ont pas pu être jointes.":"";
        announce((total?"Remise à zéro totale terminée.":"Stock et mouvements remis à zéro.")+backup+missing);
      });
      localWrites=reset.catch(()=>{});
      try { await reset; }
      catch (error) { announce(error.message); }
      finally { resetPending=false;b.disabled=false; }
    }
    if (a==="cloud-folder") linkAction(async()=>{ await Phone.pcFolder(""); await refreshPc(); });
    if (a==="cloud-key") linkAction(async()=>{ if (await Phone.pcCopy("recovery")) announce("Clé copiée. Conservez-la en dehors de OneDrive."); });
    if (/^phone-(?:stock|sale|in)(?:-gallery)?$/.test(a||"")) {
      localStorage.setItem("pc-photo-mode",a.split("-")[1]);
      Phone.photo(!a.endsWith("gallery"));
    }
    if (a==="plan-prev"||a==="plan-next") {
      planWeek=I.addDays(planWeek,a==="plan-prev"?-7:7);
      go("planning");
    }
    if (a==="plan-now"||a==="plan-test") {
      planWeek=a==="plan-test"?"2026-12-14":I.weekStart(I.shift(Date.now()).day);
      go("planning");
    }
    if (["camera","gallery","stock-camera","stock-gallery","sale-camera","sale-gallery","in-gallery"].includes(a)) {
      if (scanBusy) return formError("Une photo est déjà en cours de lecture.");
      const mode=a==="in-gallery"?"in":a.startsWith("stock-")?"stock":a.startsWith("sale-")?"sale":"handoff";
      if (mode==="handoff") {
        if (draft.photos.length>=6) return formError("Vous pouvez joindre jusqu’à six photos.");
        updateDraft(b.closest("form"));
      }
      localStorage.setItem("scan-purpose",mode);
      Phone.photo(a.endsWith("camera"));
    }
    if (a==="scan-add") document.getElementById("scan-lines").insertAdjacentHTML("beforeend",scanLine({include:true}));
    if (a==="scan-retry" && scanReview) reread(scanReview.mode,scanReview.crop);
    if (a==="scan-crop" && scanReview) {
      scanReview.cropping=!scanReview.cropping; scanReview.corner=null; render();
    }
    if (a==="scan-full" && scanReview) reread(scanReview.mode,null);
    if (a==="scan-as-sales" && scanReview) reread("sale",scanReview.crop);
    if (a==="scan-keep-entry" && scanReview?.raw) {
      scanReview.detectedSales=false;
      scanReview.result=prepareScan(Scan.proposals(scanReview.raw,scanProducts()));
      scanReview.message="Type entrée confirmé. Vérifiez la quantité et le prix unitaire de chaque ligne.";
      render();
    }
    if (["read-as-in","read-as-sale","read-as-stock"].includes(a) && scanReview && scanReview.mode!==a.slice(8))
      reread(a.slice(8),scanReview.crop);
    if (a==="zoom") document.querySelector(".photo-scroll").classList.toggle("zoom");
    if (a==="close-photo") document.querySelector(".viewer")?.remove();
    if (a==="add-line") document.getElementById("lines").insertAdjacentHTML("beforeend",line(b.closest("form")?.dataset.kind||page));
    if (a==="remove-line" && document.querySelectorAll(".movement-line").length>1) {
      const form=b.closest("form");
      b.closest(".movement-line").remove();
      updateMoney(form);
    }
    if (a==="export") {
      try { await commit(()=>{}); Phone.backup(true); }
      catch (error) { announce(error.message); }
    }
    if (a==="share-backup" && typeof Phone.shareBackup==="function") {
      try {
        await commit(()=>{});
        announce("Choisissez OneDrive, puis le dossier Number One, dans le menu de partage.");
        Phone.shareBackup();
      } catch (error) { announce(error.message); }
    }
    if (a==="import" && confirm("La restauration remplace tout le registre présent sur cet appareil. Continuer ?")) Phone.backup(false);
    if (a==="archive") {
      if (!confirm("Archiver cet employé ? Ses mouvements resteront dans le registre.")) return;
      const personId=args.id;
      try {
        await commit(s=>{
          if (s.active?.person.id===personId) throw new Error("Faites d’abord une passation.");
          s.people.find(p=>p.id===personId).archived=true;
        });
        go("team");
        announce("Employé archivé.");
      } catch(error) { formError(error.message); }
    }
  });
  document.addEventListener("input",event=>{
    const field=event.target;
    if (field.id==="search") {
      search=field.value;
      document.getElementById("catalog").innerHTML=catalogRows(search);
    }
    if (field.form?.dataset.form==="handoff") updateDraft(field.form);
    if (["qty","unit-price","cost","use"].includes(field.name)) updateMoney(field.form);
  });
  document.addEventListener("change",event=>{
    if (event.target.id==="report-date" && I.validDay(event.target.value)) {
      reportDate=event.target.value;
      render();
    }
    if (scanReview && event.target.name==="sheet-date" && I.validDay(event.target.value)) scanReview.date=event.target.value;
    const field=event.target;
    if (field.id.startsWith("filter-")) { filter[field.id.slice(7)]=field.value; render(); }
    if (field.id==="plan-picker" && I.validDay(field.value)) { planWeek=I.weekStart(field.value); go("planning"); }
    if (field.id==="scan-column") chooseColumn(field.value===""?null:Number(field.value));
    if (field.name==="catalog") {
      const name=field.closest(".scan-line")?.querySelector(".scan-name");
      if (name) name.hidden=!!field.value;
    }
    if (field.name==="product" && pcMode) {
      const row=field.closest(".movement-line"), input=row?.querySelector('[name="unit-price"]');
      const priceHint=row?.querySelector("[data-price-label]");
      const product=state.products.find(item=>item.id===field.value);
      const entry=field.form?.dataset.kind==="in";
      if (input) input.value=(entry?product?.purchase:I.salePrice(product))??"";
      if (priceHint) priceHint.textContent=entry?(product?.purchase!==undefined?"Prix d’achat du catalogue":""):
        product?.wholesale!==undefined?"Tarif de gros":product?.retail!==undefined?"Tarif normal":"";
      updateMoney(field.form);
    }
  });
  window.photoResult=(photo,error)=>{
    if (cameraMode) {
      const mode=localStorage.getItem("pc-photo-mode")||"stock";
      if (photo) {
        if (Phone.queueToPc(photo,mode)) { render(); announce("Photo ajoutée à la file d’envoi vers le PC."); }
        else announce("Impossible d’ajouter la photo à la file d’envoi.");
      } else if (error) announce(error);
      return;
    }
    if (photo && /^[a-f0-9-]{36}$/.test(photo)) {
      const purpose=localStorage.getItem("scan-purpose");
      const mode=["stock","sale","in"].includes(purpose)?purpose:"handoff";
      localStorage.removeItem("scan-purpose");
      if (mode==="handoff") {
        draft.photos.push(photo);
        saveDraft();
      }
      readPhoto(photo,mode,null,null,pcMode&&mode!=="handoff");
    }
    if (error) formError(error);
  };
  window.backupResult=async (data,error,message)=>{
    if (error) return announce(error);
    if (message) return announce(message);
    if (!data) return;
    try {
      const restored=I.validate(JSON.parse(data));
      await commit(next=>Object.assign(next,restored));
      draft={photos:[]};
      saveDraft();
      go("home");
      announce("Registre et photos restaurés.");
    } catch (_) { announce("Impossible de restaurer ce fichier. Le registre actuel a été conservé."); }
  };
  window.appBack=()=>{
    const viewer=document.querySelector(".viewer");
    if (viewer) { viewer.remove(); return true; }
    if (page==="home" || loadingError) return false;
    if (page==="scan") { go(scanTarget()); return true; }
    go({product:"stock",person:"team",planEdit:"planning",details:"history"}[page]||"home");
    return true;
  };
  if (desktop) {
    Phone.onPhoto(window.photoResult);
    Phone.onBackup(window.backupResult);
  }
  if (pcMode) {
    document.querySelectorAll("[data-pc]").forEach(button=>{button.hidden=false;});
    Phone.onPcUpdate(refreshPc);
    if (typeof Phone.onPcReceipt==="function") Phone.onPcReceipt(()=>refreshPc(true));
    refreshPc();
  }
  window.bluetoothChanged=message=>{if (cameraMode) { render(); if (message) announce(message); }};
  if (cameraMode) {
    Phone.retryPc();
    setInterval(()=>Phone.retryPc(),15000);
    setInterval(()=>{
      const target=document.getElementById("pc-phone-status");
      if (target) { try { target.innerHTML=phoneStatus(JSON.parse(Phone.pcLinkStatus())); } catch (_) {} }
    },3500);
  }
  render();
})();
