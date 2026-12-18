(() => {
  "use strict";
  const owner = {id:"owner",name:"Responsable du magasin",team:"owner"};
  const teams = {day:"Équipe de jour",night:"Équipe de nuit",owner:"Patron"};
  const dayMs = 86400000;
  const testPlan = () => ({
    "2026-12-16":{night:["Émile","Sam"]},
    "2026-12-17":{day:["Alex","Morgan"]},
    "2026-12-18":{night:["Jordan","Charlie"]},
    "2026-12-19":{day:["Émile","Sam"]},
  });
  const fresh = () => ({version:1,people:[],products:[],logs:[],active:null,planning:testPlan()});
  const isoDay = date => date.toISOString().slice(0,10);
  const parseDay = day => new Date(day + "T00:00:00Z");
  const validDay = day => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(parseDay(day).getTime()) && isoDay(parseDay(day))===day;
  const addDays = (day,amount) => isoDay(new Date(parseDay(day).getTime()+amount*dayMs));
  const weekStart = day => addDays(day,-((parseDay(day).getUTCDay()+6)%7));
  const articleKey = name => name.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const personKey = name => name.trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("fr");
  const shift = (ms) => {
    const local = new Date(ms + 3 * 3600000);
    const hour = local.getUTCHours(), weekday = local.getUTCDay();
    return {
      day:isoDay(local),
      startDay:isoDay(hour<7 ? new Date(local.getTime()-dayMs) : local),
      team:hour >= 7 && hour < 19 ? "day" : "night",
      owner:(hour >= 8 && hour < 12) || (weekday !== 0 && hour >= 16 && hour < 20),
    };
  };
  const member = (state,id) => id === owner.id ? owner : state.people.find(p=>p.id===id && !p.archived);
  function planned(state,day,team) {
    return state?.planning?.[day]?.[team] || [];
  }
  function setPlan(state,day,team,people) {
    const names=people.map(name=>name.trim().normalize("NFC")).filter(Boolean);
    if (!validDay(day) || !["day","night"].includes(team)) throw new Error("Le créneau sélectionné est invalide.");
    if (names.length>10 || names.some(name=>name.length>70)) throw new Error("Ajoutez jusqu’à dix noms de 70 caractères par créneau.");
    if (new Set(names.map(personKey)).size!==names.length) throw new Error("Chaque personne doit être inscrite une seule fois par créneau.");
    const plan=state.planning[day] || {};
    if (names.length) plan[team]=names;
    else delete plan[team];
    if (Object.keys(plan).length) state.planning[day]=plan;
    else delete state.planning[day];
  }
  function validate(state) {
    const identifier = val => typeof val === "string" && /^(?:owner|[a-f0-9-]{32,36})$/.test(val);
    const text = val => typeof val === "string";
    const count = val => Number.isSafeInteger(val) && val >= 0;
    const person = p => p && identifier(p.id) && text(p.name) && Object.prototype.hasOwnProperty.call(teams,p.team);
    const rows = (values,check) => Array.isArray(values) && values.every(check);
    const product = p => p && identifier(p.id) && text(p.name);
    const photo = value => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
    const parts = (r,total) => r.parts===undefined || (rows(r.parts,p=>p && count(p.qty) &&
      (p.unitPrice===undefined||count(p.unitPrice)) && (p.cost===undefined||count(p.cost)) &&
      (p.damaged===undefined||count(p.damaged)&&p.damaged<=p.qty)) && r.parts.length>0 &&
      r.parts.reduce((sum,part)=>sum+part.qty,0)===total);
    const entry = e => e && count(e.at) && person(e.person) && (e.receiptId===undefined||photo(e.receiptId)) &&
      (e.sheetDate===undefined||validDay(e.sheetDate)) && (e.kind === "handoff"
      ? count(e.startAt) && person(e.next) && text(e.note) && rows(e.photos,photo) &&
        rows(e.rows,r=>product(r) && count(r.in) && count(r.out) && Number.isSafeInteger(r.opening) &&
          Number.isSafeInteger(r.expected) && (r.count===null || count(r.count)) && (r.delta===null || Number.isSafeInteger(r.delta)))
      : e.kind==="inventory" ? rows(e.photos,photo) &&
        rows(e.rows,r=>product(r) && Number.isSafeInteger(r.expected) && count(r.count) && Number.isSafeInteger(r.delta) && parts(r,r.count))
      : ["in","out"].includes(e.kind) && text(e.detail) && rows(e.lines,r=>product(r) && count(r.qty) && Number.isSafeInteger(r.after) &&
        (r.unitPrice===undefined || count(r.unitPrice)) && parts(r,r.qty) &&
        (r.damaged===undefined || (e.kind==="in" && count(r.damaged) && r.damaged<=r.qty)) &&
        (r.cost===undefined || (e.kind==="in" && count(r.cost)))) &&
        (e.photos===undefined || rows(e.photos,photo)) &&
        (e.fingerprint===undefined || /^[a-f0-9]{64}$/.test(e.fingerprint)));
    const active = state?.active;
    if (state?.version !== 1 || (state.resetAt!==undefined && !count(state.resetAt)) ||
        !rows(state.people,person) || state.people.filter(p=>!p.archived).length > 10 ||
        !rows(state.products,p=>product(p) && Number.isSafeInteger(p.stock) &&
          (p.description===undefined||text(p.description)) && (p.notes===undefined||text(p.notes)) &&
          ["retail","wholesale","purchase"].every(key=>p[key]===undefined||count(p[key]))) || !rows(state.logs,entry) ||
        (active !== null && !(active && person(active.person) && count(active.at) && count(active.start) && active.start<=state.logs.length))) {
      throw new Error("Cette sauvegarde ne contient pas un registre Number One valide.");
    }
    if (!Object.prototype.hasOwnProperty.call(state,"planning")) state.planning=testPlan();
    if (!state.planning || Array.isArray(state.planning) || typeof state.planning!=="object" ||
        !Object.entries(state.planning).every(([day,plan])=>validDay(day) && plan && !Array.isArray(plan) && typeof plan==="object" &&
          Object.entries(plan).every(([team,names])=>["day","night"].includes(team) &&
            rows(names,name=>text(name) && name.trim() && name.length<=70) && names.length<=10 &&
            new Set(names.map(personKey)).size===names.length))) {
      throw new Error("Cette sauvegarde ne contient pas un planning hebdomadaire valide.");
    }
    return state;
  }
  function isPlanned(person,time,state) {
    const slot=shift(time);
    return person.team!=="owner" && planned(state,slot.startDay,slot.team).some(name=>personKey(name)===personKey(person.name));
  }
  function eligible(person,time,state) {
    if (!person) return false;
    const slot=shift(time);
    return person.team==="owner" ? slot.owner : person.team===slot.team || isPlanned(person,time,state);
  }
  function candidates(state,time) {
    return [...state.people.filter(p=>!p.archived),owner].filter(p=>eligible(p,time,state))
      .sort((a,b)=>Number(isPlanned(b,time,state))-Number(isPlanned(a,time,state)))
      .map(person=>onDuty(person,time));
  }
  function crew(state) {
    const active=state.active;
    if (!active) return [];
    if (active.person.id===owner.id) return [owner];
    return state.people.filter(person=>!person.archived &&
      (person.id===active.person.id || person.team===active.person.team || isPlanned(person,active.at,state)))
      .map(person=>({...person,team:active.person.team}));
  }
  const onDuty = (person,time) => ({...person,team:person.team==="owner"?"owner":shift(time).team});
  const sameShift = (a,b) => {
    const first=shift(a), second=shift(b);
    return first.startDay===second.startDay && first.team===second.team;
  };
  const quantity = (raw,min=0) => {
    if (!/^\d+$/.test(String(raw).trim()) || +raw < min || +raw > 1000000) {
      throw new Error("Saisissez une quantité entière entre " + min + " et 1 000 000.");
    }
    return +raw;
  };
  function opening(state,id,at) {
    if (state.active) throw new Error("Un service est déjà ouvert.");
    const person = member(state,id);
    if (!eligible(person,at,state)) throw new Error("Choisissez un responsable disponible sur le créneau actuel.");
    state.active = {person:onDuty(person,at), at, start:state.logs.length};
  }
  function move(state,{personId,kind,lines,detail,photo,fingerprint,sheetDate},at) {
    const sheet=Boolean(validDay(sheetDate) && photo && ["in","out"].includes(kind));
    if (!sheet && !state.active) throw new Error("Ouvrez un service avant de saisir un mouvement.");
    const actor = sheet ? (personId?member(state,personId):state.active?.person||owner) :
      crew(state).find(person=>person.id===personId);
    if (!actor) throw new Error("Choisissez un membre du service en cours.");
    const person=actor;
    if (!sheet && person.id === "owner" && !shift(at).owner) throw new Error("Le créneau du patron est terminé. Enregistrez sa passation.");
    if (kind !== "in" && kind !== "out") throw new Error("Choisissez une entrée ou une sortie.");
    if (photo && !/^[a-f0-9-]{36}$/.test(photo)) throw new Error("La photo du mouvement est invalide.");
    if (photo && state.logs.some(entry=>
        (entry.photos?.includes(photo) || (fingerprint && entry.fingerprint===fingerprint)))) {
      throw new Error("Cette photo figure déjà dans le registre.");
    }
    const movement=groupLines(state,lines,kind).map(line=>{
      const stock=state.products.find(product=>product.id===line.id).stock;
      const after=stock+movementDelta(kind,line);
      if (kind==="out" && after<0 && !sheet) throw new Error("Stock insuffisant pour "+line.name+" ("+stock+" disponibles).");
      return {...line,after};
    });
    for (const line of movement) state.products.find(p=>p.id===line.id).stock=line.after;
    const entry={kind,at,person:{...person},detail:detail.trim(),lines:movement};
    if (sheet) entry.sheetDate=sheetDate;
    if (photo) entry.photos=[photo];
    if (fingerprint && /^[a-f0-9]{64}$/.test(fingerprint)) entry.fingerprint=fingerprint;
    state.logs.push(entry);
  }
  function price(raw,maximum,label) {
    if (raw===undefined || raw==="") return undefined;
    if (!/^\d+$/.test(String(raw)) || Number(raw)>maximum) throw new Error("Vérifiez "+label+".");
    return Number(raw);
  }
  const movementDelta=(kind,line)=>kind==="in"?line.qty-(line.damaged||0):-line.qty;
  const entryAmount=(kind,line)=>kind==="in" && line.cost!==undefined?line.cost:
    line.unitPrice===undefined?undefined:line.qty*line.unitPrice;
  const rawParts=line=>line.parts||[line];
  function amountSummary(kind,line) {
    let amount=0, unpriced=0, priced=0;
    for (const part of rawParts(line)) {
      const value=entryAmount(kind,part);
      if (value===undefined) unpriced+=part.qty; else {amount+=value;priced++;}
    }
    return {amount,unpriced,priced};
  }
  function groupLines(state,lines,kind) {
    if (!lines.length) throw new Error("Ajoutez au moins un article.");
    const groups=new Map();
    for (const part of lines) {
      const product=state.products.find(p=>p.id===part.id);
      if (!product) throw new Error("Cet article n’est pas dans le stock.");
      const qty=quantity(part.qty,kind==="inventory"?0:1);
      const unitPrice=kind==="inventory"?undefined:price(part.unitPrice,10000000,"le prix unitaire de "+product.name);
      const damaged=kind==="in"&&part.damaged?quantity(part.damaged):0;
      if (damaged>qty) throw new Error("La quantité abîmée dépasse la quantité livrée pour "+product.name+".");
      const cost=kind!=="in"?undefined:unitPrice===undefined?
        price(part.cost,10000000000000,"le montant d’achat de "+product.name):qty*unitPrice;
      if (!groups.has(part.id)) groups.set(part.id,{id:part.id,name:product.name,parts:[]});
      groups.get(part.id).parts.push({qty,...(unitPrice===undefined?{}:{unitPrice}),...(damaged?{damaged}:{}),
        ...(cost===undefined?{}:{cost})});
    }
    return [...groups.values()].map(({id,name,parts})=>{
      if (parts.length===1) return {id,name,...parts[0]};
      const qty=parts.reduce((sum,part)=>sum+part.qty,0);
      const damaged=parts.reduce((sum,part)=>sum+(part.damaged||0),0);
      return {id,name,qty,parts,...(damaged?{damaged}:{})};
    });
  }
  function totals(logs) {
    const index = new Map();
    for (const entry of logs) {
      if (entry.kind !== "in" && entry.kind !== "out") continue;
      for (const line of entry.lines) {
        const row = index.get(line.id) || {in:0,out:0};
        row[entry.kind] += line.qty-(line.damaged||0);
        index.set(line.id,row);
      }
    }
    return index;
  }
  function handoff(state,{nextId,photos,counts,note},at) {
    if (!state.active) throw new Error("Aucun service à transmettre.");
    const next = member(state,nextId);
    if (!eligible(next,at,state)) throw new Error("Le responsable entrant doit être disponible à l’heure actuelle.");
    if (next.id === state.active.person.id && sameShift(at,state.active.at)) throw new Error("Choisissez un autre responsable pour prendre le relais.");
    if (!photos.length) throw new Error("Ajoutez au moins une photo de la fiche d’inventaire.");
    const period = state.logs.slice(state.active.start);
    const changes = totals(period);
    const adjustments = new Map();
    for (const entry of period) {
      if (entry.kind !== "inventory") continue;
      for (const row of entry.rows) adjustments.set(row.id,(adjustments.get(row.id)||0)+row.delta);
    }
    const rows = state.products.map(p => {
      const inOut = changes.get(p.id) || {in:0,out:0};
      const count = Object.prototype.hasOwnProperty.call(counts,p.id) && counts[p.id] !== "" ? quantity(counts[p.id]) : null;
      const adjustment = adjustments.get(p.id)||0;
      return {id:p.id,name:p.name,in:inOut.in,out:inOut.out,
        opening:p.stock - inOut.in + inOut.out - adjustment,expected:p.stock,count,adjustment,
        delta:count === null ? null : count-p.stock};
    });
    for (const row of rows) if (row.count !== null) state.products.find(p=>p.id===row.id).stock = row.count;
    const incoming=onDuty(next,at);
    state.logs.push({kind:"handoff",at,startAt:state.active.at,person:state.active.person,
      next:incoming,photos:[...photos],note:note.trim(),rows});
    state.active = {person:incoming,at,start:state.logs.length};
  }
  function inventory(state,photo,counts,at,sheetDate) {
    for (const line of counts) if (!state.products.some(product=>product.id===line.id)&&line.name) {
      state.products.push({id:line.id,name:line.name,stock:0});
    }
    const rows=groupLines(state,counts,"inventory").map(({id,name,qty:count,parts})=>{
      const p=state.products.find(product=>product.id===id);
      const expected=p.stock;
      p.stock=count;
      return {id,name,expected,count,delta:count-expected,...(parts?{parts}:{})};
    });
    state.logs.push({kind:"inventory",at,person:{...(state.active?.person||owner)},photos:[photo],rows,
      ...(sheetDate?{sheetDate}:{})});
  }

  function replaceEntry(state,index,{kind,lines,personId,detail,sheetDate},editedAt) {
    const previous=state.logs[index];
    if (!previous || previous.kind==="handoff" || !["in","out","inventory"].includes(kind) || !validDay(sheetDate))
      throw new Error("Ce mouvement n’est plus modifiable.");
    const person=member(state,personId)||(personId===previous.person.id?previous.person:null);
    if (!person) throw new Error("Choisissez la personne responsable.");
    const grouped=groupLines(state,lines,kind);
    const affected=new Set([...grouped,...(previous.lines||previous.rows)].map(line=>line.id));
    const balances=new Map(state.products.filter(product=>affected.has(product.id)).map(product=>[product.id,product.stock]));
    for (let i=state.logs.length-1;i>=index;i--) {
      const entry=state.logs[i];
      for (const row of entry.lines||entry.rows) if (affected.has(row.id)) {
        if (entry.lines) balances.set(row.id,balances.get(row.id)-movementDelta(entry.kind,row));
        else if (row.count!==null) balances.set(row.id,row.expected);
      }
    }
    const replacement={kind,at:previous.at,person:{...person},sheetDate,editedAt};
    for (const key of ["photos","missingPhotos","receiptId","fingerprint"]) if (previous[key]!==undefined) replacement[key]=previous[key];
    if (kind==="inventory") {
      replacement.photos||=[];
      replacement.rows=grouped.map(({id,name,qty,parts})=>({id,name,count:qty,...(parts?{parts}:{})}));
    } else {
      replacement.detail=detail.trim();
      replacement.lines=grouped;
    }
    state.logs[index]=replacement;
    let start=0;
    for (let i=index-1;i>=0;i--) if (state.logs[i].kind==="handoff") {start=i+1;break;}
    for (let i=index;i<state.logs.length;i++) {
      const entry=state.logs[i];
      let movements,adjustments;
      if (entry.kind==="handoff") {
        const since=state.logs.slice(start,i).filter(log=>start>0||log.at>=entry.startAt);
        movements=totals(since);
        adjustments=new Map();
        for (const log of since) if (log.kind==="inventory") for (const line of log.rows)
          adjustments.set(line.id,(adjustments.get(line.id)||0)+line.delta);
        start=i+1;
      }
      for (const row of entry.lines||entry.rows) if (affected.has(row.id)) {
        const stock=balances.get(row.id);
        if (entry.lines) {
          row.after=stock+movementDelta(entry.kind,row);
          balances.set(row.id,row.after);
        } else {
          row.expected=stock;
          row.delta=row.count===null?null:row.count-stock;
          if (row.count!==null) balances.set(row.id,row.count);
          if (entry.kind==="handoff") {
            const movement=movements.get(row.id)||{in:0,out:0};
            row.in=movement.in; row.out=movement.out; row.adjustment=adjustments.get(row.id)||0;
            row.opening=stock-row.in+row.out-row.adjustment;
          }
        }
      }
    }
    for (const product of state.products) if (affected.has(product.id)) product.stock=balances.get(product.id);
  }

  const logDay = entry => entry.sheetDate||shift(entry.at).day;
  const salePrice=product=>product?.wholesale??product?.retail;
  function reset(state,at,mode="partial") {
    if (mode==="total") {
      state.products=[];
      state.people=[];
      state.planning={};
    } else {
      state.products.forEach(product=>{product.stock=0;});
    }
    state.logs=[];
    state.active=null;
    state.resetAt=at;
  }
  function report(state,period,day) {
    const start=period==="week"?weekStart(day):period==="month"?day.slice(0,7)+"-01":day;
    const end=period==="week"?addDays(start,7):period==="month"?
      isoDay(new Date(Date.UTC(parseDay(start).getUTCFullYear(),parseDay(start).getUTCMonth()+1,1))):addDays(start,1);
    const days=new Map();
    for (let date=start;date<end;date=addDays(date,1)) {
      days.set(date,{date,entered:0,sold:0,damaged:0,revenue:0,cost:0,noPrice:0,noCost:0,sheets:0,counts:0});
    }
    for (const entry of state.logs) {
      const row=days.get(logDay(entry));
      if (!row) continue;
      if (entry.photos?.length && entry.kind!=="handoff") row.sheets++;
      if (entry.kind==="inventory") row.counts++;
      if (entry.kind==="in") for (const item of entry.lines) {
        row.entered+=item.qty-(item.damaged||0);
        row.damaged+=item.damaged||0;
        const money=amountSummary("in",item);
        if (!money.priced || money.unpriced) row.noCost++;
        row.cost+=money.amount;
      }
      if (entry.kind==="out") for (const item of entry.lines) {
        row.sold+=item.qty;
        const money=amountSummary("out",item);
        row.noPrice+=money.unpriced;
        row.revenue+=money.amount;
      }
    }
    return [...days.values()];
  }
  globalThis.Inventory = {owner,teams,fresh,shift,eligible,member,quantity,opening,move,totals,handoff,inventory,validate,
    validDay,addDays,weekStart,planned,setPlan,isPlanned,candidates,crew,sameShift,articleKey,logDay,report,salePrice,reset,
    amountSummary,entryAmount,rawParts,replaceEntry};
})();
