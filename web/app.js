import {LIVE_CODEX as local} from "./runtime.js";
import {setupInsights} from "./insights.js";
import {setupControls} from "./controls.js";
import {demoData} from "./demo.js";

const el = (id) => document.getElementById(id);
const fa = new Intl.NumberFormat("fa");
const pct = new Intl.NumberFormat("fa", {style:"percent", maximumFractionDigits:1});
const utc = new Intl.DateTimeFormat("fa-IR-u-ca-gregory", {dateStyle:"medium", timeZone:"UTC"});
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const zero = (size) => Array(size).fill(0);
const plus = (a,b) => a.map((n,i) => n + b[i]);
const missing = "unassigned";
const projectName = "بدون پروژه";
const filesKind = "codex-usage-monitor/1";
const text = (v, fallback) => typeof v === "string" && v.trim() ? v.slice(0,300) : fallback;
const dateText = (day) => day && isoDay.test(day) ? utc.format(new Date(day+"T00:00:00Z")) : "—";
const dateOK = (day) => isoDay.test(day) && Number.isFinite(Date.parse(day));
const sumsByProject = new Map();
const projectKeys = new Map();
let database;
let state = {chats:[], links:[], snapshot:null};
let live = null;
let view = "projects";
let busy = false;
let refreshBusy = false;
let shown = [];
let writeQueue = Promise.resolve();
const emptyRecords = [];
let demo = false;
const dashboardSections = ["overview","analysis","budget"];

function showDashboardSection() {
  const hash=location.hash.slice(1);
  const selected=dashboardSections.includes(hash)?hash:"overview";
  for (const id of dashboardSections) {
    el(id).hidden=id!==selected;
    const link=document.querySelector('.dashboard-nav a[href="#'+id+'"]');
    if (id===selected) link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange",showDashboardSection);
showDashboardSection();

function notice(message, error=false) {
  el("notice").textContent = message;
  el("notice").dataset.error = String(error);
  el("notice").hidden = !message;
}

function openDatabase() {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open("codex-usage-monitor",1);
    req.onupgradeneeded = () => req.result.createObjectStore("usage");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function databaseState(next) {
  return new Promise((resolve,reject) => {
    const write = next !== undefined;
    const tx = database.transaction("usage",write ? "readwrite" : "readonly");
    const store = tx.objectStore("usage");
    const request = write ? store.put(next,"state") : store.get("state");
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error("IndexedDB"));
  });
}

function update(make) {
  const save = writeQueue.then(async () => {
    if (!database) throw new Error("ذخیرهٔ محلی مرورگر در دسترس نیست.");
    const next = make(state);
    await databaseState(next);
    state = next;
    syncProjects();
    render();
  });
  writeQueue = save.catch(() => {});
  return save;
}

function saveFile(data,name,mime) {
  const url = URL.createObjectURL(new Blob(data,{type:mime}));
  const link = document.createElement("a");
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

function cleanDays(days,size) {
  if (!days || typeof days !== "object" || Array.isArray(days)) throw new Error("قالب شمارنده‌های گزارش معتبر نیست.");
  return Object.fromEntries(Object.entries(days).map(([day,counts]) => {
    if (!dateOK(day) || !Array.isArray(counts) || counts.length !== size ||
        !counts.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error("قالب شمارنده‌های گزارش معتبر نیست.");
    return [day,counts];
  }));
}

async function portableKey(raw) {
  if (!raw) return missing;
  if (!projectKeys.has(raw)) {
    const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw));
    projectKeys.set(raw,Array.from(new Uint8Array(digest)).map(n=>n.toString(16).padStart(2,"0")).join(""));
  }
  return projectKeys.get(raw);
}

async function cleanCodex(report, fromLive) {
  if (!report || (!fromLive && report.format !== filesKind) || !Array.isArray(report.sessions)) {
    throw new Error("گزارش قابل‌انتقال Codex معتبر نیست.");
  }
  const rows = new Map();
  for (const row of report.sessions) {
    if (!row || typeof row.id !== "string" || !row.id || row.id.length > 250 ||
        typeof row.project !== "string" || (!fromLive && row.project !== missing && !/^[a-f0-9]{64}$/.test(row.project))) {
      throw new Error("شناسهٔ چت یا پروژهٔ Codex معتبر نیست.");
    }
    rows.set(row.id,{id:row.id,title:text(row.title,"چت بدون عنوان"),
      project:fromLive ? await portableKey(row.project) : row.project,
      project_name:text(row.project_name,projectName), days:cleanDays(row.days,6)});
  }
  return {format:filesKind,sessions:[...rows.values()],captured:text(report.captured || report.scanned,"")};
}

const realCodex = () => live || state.snapshot;
const currentCodex = () => demo ? demoData : realCodex();
const currentChats = () => demo ? demoData.chats : state.chats;
const currentLinks = () => demo ? demoData.links : state.links;

const controls=setupControls({local,todayUsage:()=>{
  const report=realCodex();
  if (!report?.sessions.length) return null;
  const today=new Date().toISOString().slice(0,10);
  const entries=report.sessions.map(row=>row.days[today]).filter(Boolean);
  return live || entries.length ? entries.reduce((sum,counts)=>sum+counts[5],0) : null;
}});

function insightRows(source) {
  if (source === "codex") {
    return (currentCodex()?.sessions || []).map(row=>({...row,projectName:row.project_name}));
  }
  const links=new Map(currentLinks());
  return currentChats().map(row=>{
    const link=links.get(row.id);
    return {...row,project:link?.id || missing,projectName:sumsByProject.get(link?.id) || link?.name || projectName};
  });
}

const insights=setupInsights({
  rowsFor:insightRows,
  range:()=>({from:el("since").value,to:el("until").value,project:el("project").value}),
  records:()=>state.experiments || emptyRecords,
  save:(record)=>demo ? Promise.reject(new Error("ذخیرهٔ دادهٔ آزمایشی")) : update(current=>{
    const experiments=[...(current.experiments || [])];
    const index=experiments.findIndex(item=>item.id===record.id);
    if (index<0) experiments.push(record);
    else experiments[index]=record;
    return {...current,experiments};
  }),
});

function syncProjects() {
  const select = el("project");
  const selected = select.value;
  sumsByProject.clear();
  for (const row of currentCodex()?.sessions || []) sumsByProject.set(row.project,row.project_name);
  // Retain meaningful labels when an imported report is temporarily unavailable.
  for (const [,link] of currentLinks()) if (!sumsByProject.has(link.id)) sumsByProject.set(link.id,link.name);
  select.replaceChildren(new Option("همهٔ پروژه‌ها",""));
  for (const [id,name] of [...sumsByProject].sort(([,a],[,b]) => a.localeCompare(b,"fa"))) select.add(new Option(name,id));
  if (!sumsByProject.has(missing)) select.add(new Option(projectName,missing));
  select.value = [...select.options].some(o => o.value===selected) ? selected : "";
}

function collect() {
  const from=el("since").value, to=el("until").value, selected=el("project").value;
  const dates=new Map(), groups=new Map(), codex=[], chatgpt=[];
  const links=new Map(currentLinks());
  const include = (day) => (!from || day >= from) && (!to || day <= to) && (day !== "undated" || (!from && !to));
  const accumulate = (item, source) => {
    const isCodex = source === "codex";
    const rows = isCodex ? codex : chatgpt;
    const link = isCodex ? {id:item.project,name:item.project_name} : links.get(item.id);
    const project = link?.id || missing;
    if (selected && selected !== project) return;
    const measure = (values) => isCodex ? values[5] : values[0]+values[1];
    let sum = zero(isCodex ? 6 : 2);
    let last = "";
    let has = false;
    for (const [day,counts] of Object.entries(item.days)) {
      if (!include(day)) continue;
      has=true;
      sum=plus(sum,counts);
      if (day === "undated") continue;
      if (day>last) last=day;
      const pair=dates.get(day)||[0,0];
      pair[isCodex?0:1]+=measure(counts);
      dates.set(day,pair);
    }
    if ((from || to) && !has) return;
    const name = sumsByProject.get(project) || link?.name || projectName;
    const row = {id:item.id,name:item.title,project,project_name:name,last,sum,total:measure(sum)};
    rows.push(row);
    const group = groups.get(project) || {id:project,name,codex:0,chatgpt:0,codexChats:0,gptChats:0};
    group[source] += row.total;
    group[isCodex ? "codexChats" : "gptChats"] += 1;
    groups.set(project,group);
  };
  for (const item of currentCodex()?.sessions || []) accumulate(item,"codex");
  for (const item of currentChats()) accumulate(item,"chatgpt");
  return {codex,chatgpt,groups:[...groups.values()],dates:[...dates].sort(([a],[b])=>a.localeCompare(b))};
}

function tab(value, reset=true) {
  view=value;
  const ids={projects:"projects-view",codex:"codex-view",chatgpt:"chatgpt-view"};
  for (const [mode,id] of Object.entries(ids)) el(id).setAttribute("aria-pressed",String(mode===view));
  if (reset) el("search").value="";
  render();
}

function action(label, fn) {
  const button=document.createElement("button");
  button.type="button"; button.textContent=label; button.onclick=fn;
  return button;
}

function linkSelect(row) {
  const select=document.createElement("select");
  select.setAttribute("aria-label","پروژه برای «"+row.name+"»");
  select.add(new Option(projectName,missing));
  for (const [key,name] of sumsByProject) if (key!==missing) select.add(new Option(name,key));
  select.value=row.project;
  select.disabled=demo;
  select.addEventListener("change",async()=>{
    const chosen=select.value;
    select.disabled=true;
    try {
      await update((current) => {
        const links=new Map(current.links);
        if (chosen===missing) links.delete(row.id);
        else links.set(row.id,{id:chosen,name:sumsByProject.get(chosen)});
        return {...current,links:[...links]};
      });
    } catch {
      select.disabled=false;
      select.value=row.project;
      notice("پیوند در حافظهٔ محلی مرورگر ذخیره نشد.",true);
    }
  });
  return select;
}

function renderTable(result) {
  const tableConfig={
    projects:["پروژه","Codex · ثبت‌شده","ChatGPT · تخمینی","چت‌های Codex","چت‌های ChatGPT"],
    codex:["چت","کل توکن ثبت‌شده","ورودی بدون کش","ورودی از کش","خروجی","آخرین فعالیت"],
    chatgpt:["چت","پیوند به پروژه","کل توکن تخمینی","متن کاربر","متن دستیار","آخرین پیام"]
  };
  const cols=tableConfig[view], head=document.createElement("tr");
  for (const name of cols) {
    const th=document.createElement("th"); th.scope="col"; th.textContent=name; head.append(th);
  }
  el("columns").replaceChildren(head);
  const query=el("search").value.trim().toLowerCase();
  const candidates=view==="projects"?result.groups:result[view];
  shown=candidates.filter(r=>(r.name+" "+(r.project_name||"")).toLowerCase().includes(query)).sort((a,b)=>{
    if (view==="projects") return b.codex-a.codex || b.chatgpt-a.chatgpt || a.name.localeCompare(b.name);
    return b.total-a.total || a.name.localeCompare(b.name);
  });
  const body=el("rows");
  body.replaceChildren();
  for (const row of shown) {
    const tr=body.insertRow(), first=tr.insertCell();
    if (view==="projects") {
      first.append(action(row.name,()=>{
        el("project").value=row.id; tab(row.codexChats?"codex":"chatgpt");
      }));
      for (const n of [row.codex,row.chatgpt,row.codexChats,row.gptChats]) tr.insertCell().textContent=fa.format(n);
    } else {
      first.textContent=row.name;
      const subtitle=document.createElement("small"); subtitle.textContent=row.project_name; first.append(subtitle);
      if (view==="chatgpt") {
        tr.insertCell().append(linkSelect(row));
        for (const n of [row.total,...row.sum]) tr.insertCell().textContent=fa.format(n);
      } else {
        const [input,cached,,output]=row.sum;
        for (const n of [row.total,input-cached,cached,output]) tr.insertCell().textContent=fa.format(n);
      }
      tr.insertCell().textContent=dateText(row.last);
    }
  }
  if (!shown.length) {
    const empty=body.insertRow().insertCell(); empty.colSpan=cols.length; empty.className="empty";
    if (!currentCodex()?.sessions.length && !currentChats().length) empty.textContent="برای شروع، خروجی ChatGPT یا گزارش قابل‌انتقال Codex را وارد کن.";
    else empty.textContent="با این فیلترها ردیفی پیدا نشد.";
  }
  el("export").disabled=!shown.length;
}

function renderChart(dates) {
  const chart=el("chart"); chart.replaceChildren();
  if (!dates.length) {
    const p=document.createElement("p"); p.textContent="هنوز دادهٔ زمان‌دار در این بازه وجود ندارد."; chart.append(p); return;
  }
  const step=Math.ceil(dates.length/44), groups=[];
  for (let i=0;i<dates.length;i+=step) {
    const slice=dates.slice(i,i+step);
    groups.push([slice[0][0],slice.at(-1)[0],slice.reduce((total,[,values])=>plus(total,values),[0,0])]);
  }
  const maxima=[0,1].map(k=>Math.max(1,...groups.map(g=>g[2][k])));
  for (const [index,[from,to,values]] of groups.entries()) {
    const bar=action("",()=>{el("since").value=from;el("until").value=to;render();}); bar.className="bar";
    bar.title=dateText(from)+(from===to?"":" تا "+dateText(to))+" · Codex "+fa.format(values[0])+" · ChatGPT "+fa.format(values[1]);
    bar.setAttribute("aria-label",bar.title);
    const canvas=document.createElement("canvas");canvas.width=96;canvas.height=212;
    const ctx=canvas.getContext("2d");
    for (const [i,fill] of ["#146057","#a55225"].entries()) {
      if (!values[i]) continue;
      const h=Math.max(2,212*values[i]/maxima[i]);ctx.fillStyle=fill;ctx.fillRect(i*47+3,212-h,41,h);
    }
    const label=document.createElement("small");label.textContent=index%Math.ceil(groups.length/9)===0?from.slice(5):"";
    bar.append(canvas,label);chart.append(bar);
  }
}

function render() {
  el("filter-active").hidden=!["project","since","until"].some(id=>el(id).value);
  const result=collect();
  const codex=result.codex.reduce((total,row)=>plus(total,row.sum),zero(6));
  const gpt=result.chatgpt.reduce((total,row)=>plus(total,row.sum),zero(2));
  el("total").textContent=currentCodex()?fa.format(codex[5]):"—";
  el("coverage").textContent=currentCodex()
    ? fa.format(result.codex.length)+" چت · "+fa.format(codex[0]-codex[1])+" ورودی بدون کش"+(codex[0]?" · "+pct.format(codex[1]/codex[0])+" سهم کش":"")
    : "از «داده‌ها و فایل‌ها» گزارش Codex را وارد کن.";
  el("estimate").textContent=currentChats().length?fa.format(gpt[0]+gpt[1]):"—";
  el("estimate-detail").textContent=currentChats().length
    ? fa.format(result.chatgpt.length)+" چت · "+fa.format(gpt[0])+" متن کاربر · "+fa.format(gpt[1])+" متن دستیار"
    : "فایل ZIP رسمی یا JSON گفتگو را انتخاب کن.";
  el("save-codex").hidden=demo || !realCodex();
  el("data-setup").hidden=demo || Boolean(realCodex()?.sessions.length || state.chats.length);
  el("demo-banner").hidden=!demo;
  renderTable(result);renderChart(result.dates);
  insights.refresh();
  controls.updateDaily();
}

async function refresh() {
  if (!local || refreshBusy) return;
  refreshBusy=true;
  try {
    const response=await fetch("/api/usage",{cache:"no-store"});
    if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) throw new Error("No local API");
    const data=await response.json();
    live=await cleanCodex(data,true);
    controls.folders(data.sessions.map(row=>row.cwd));
    el("status").textContent="پایش زندهٔ Codex";
    if (data.failures || data.unreadable || data.forks || data.duplicates) {
      notice("وضعیت لاگ Codex · "+fa.format(data.failures)+" فایل ناخوانا · "+fa.format(data.unreadable)+
        " رکورد معیوب · "+fa.format(data.forks)+" شاخهٔ نامشخص · "+fa.format(data.duplicates)+" رونوشت نشست");
    }
    syncProjects();render();
  } catch { el("status").textContent=live?"آخرین دادهٔ محلی":"پردازش در مرورگر"; }
  finally { refreshBusy=false; }
}

function runImport(files) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker("import-worker.js",{type:"module"});
    const finish=(callback,value)=>{worker.terminate();callback(value);};
    worker.onmessage=({data})=>{
      if (data.error) finish(reject,new Error(data.error));
      else if (data.chats) finish(resolve,data);
      else notice("در حال شمارش · "+fa.format(data.progress)+" گفتگو پردازش شد.");
    };
    worker.onerror=()=>finish(reject,new Error("ماژول شمارش بارگذاری نشد."));
    worker.postMessage(files);
  });
}

async function importChat(files) {
  if (busy || !files.length) return;
  busy=true;el("import-chat").disabled=true;notice("در حال خواندن فایل در مرورگر…");
  try {
    const {chats,skipped}=await runImport(files);
    demo=false;
    await update(current=>{
      const merged=new Map(current.chats.map(chat=>[chat.id,chat]));
      for (const chat of chats) {
        const previous=merged.get(chat.id);
        if (!previous || chat.updated>=previous.updated) merged.set(chat.id,chat);
      }
      return {...current,chats:[...merged.values()]};
    });
    el("project").value=""; tab("chatgpt");
    notice(fa.format(chats.length)+" گفتگو پردازش شد."+(skipped?" "+fa.format(skipped)+" رکورد بدون ساختار گفتگو کنار گذاشته شد.":""));
  } catch(error) { notice(error.message,true); }
  finally { busy=false;el("import-chat").disabled=false; }
}

function csvCell(value) {
  let str=String(value??"");
  if (typeof value==="string" && /^(?:\s*[=+@-]|[\t\r\n])/.test(str)) str="'"+str;
  return '"'+str.replaceAll('"','""')+'"';
}

function saveCSV() {
  const lines=view==="projects"?[
    ["project","codex_recorded_tokens","chatgpt_estimated_text_tokens","codex_chats","chatgpt_chats"],
    ...shown.map(r=>[r.name,r.codex,r.chatgpt,r.codexChats,r.gptChats])
  ]:view==="codex"?[
    ["title","project","input_tokens","cached_input_tokens","cache_write_input_tokens","output_tokens","reasoning_output_tokens","total_recorded_tokens","last_activity_utc"],
    ...shown.map(r=>[r.name,r.project_name,...r.sum,r.last])
  ]:[
    ["title","project","estimated_user_text_tokens","estimated_assistant_text_tokens","total_estimated_text_tokens","last_message_utc"],
    ...shown.map(r=>[r.name,r.project_name,...r.sum,r.total,r.last])
  ];
  saveFile(["\uFEFF",lines.map(row=>row.map(csvCell).join(",")).join("\r\n")],"tokens-"+view+".csv","text/csv;charset=utf-8");
}

for (const [id,mode] of [["projects-view","projects"],["codex-view","codex"],["chatgpt-view","chatgpt"]]) {
  el(id).addEventListener("click",()=>tab(mode));
}
for (const id of ["project","since","until"]) el(id).addEventListener("change",render);
el("search").addEventListener("input",()=>renderTable(collect()));
el("clear").onclick=()=>{for (const id of ["project","since","until","search"]) el(id).value="";render();};
el("import-chat").onclick=()=>el("chat-file").click();
el("setup-chat").onclick=()=>el("chat-file").click();
el("chat-file").onchange=({target})=>{const files=[...target.files];target.value="";void importChat(files);};
el("import-codex").onclick=()=>el("codex-file").click();
el("setup-codex").onclick=()=>el("codex-file").click();
el("codex-file").onchange=async({target})=>{
  const file=target.files[0];target.value="";
  if (!file) return;
  try {
    if (file.size>64*1024*1024) throw new Error("حجم گزارش Codex بیشتر از ۶۴ مگابایت است.");
    const snapshot=await cleanCodex(JSON.parse(await file.text()),false);
    demo=false;
    await update(current=>({...current,snapshot}));
    notice(live?"گزارش ذخیره شد. این صفحه فعلاً لاگ زندهٔ Codex را نمایش می‌دهد.":"گزارش Codex در همین مرورگر ذخیره شد.");
  } catch(error) {notice(error.message,true);}
};
el("save-codex").onclick=()=>{
  if (!demo && realCodex()) saveFile([JSON.stringify(realCodex())],"codex-usage-report.json","application/json");
};
function toggleDemo(enabled) {
  demo=enabled;
  for (const id of ["project","since","until","search"]) el(id).value="";
  syncProjects();
  tab("projects");
}
el("show-demo").onclick=()=>toggleDemo(true);
el("hide-demo").onclick=()=>toggleDemo(false);
el("export").onclick=saveCSV;
el("forget").onclick=async()=>{
  if (!confirm("داده‌های واردشده، پیوندهای پروژه و مقایسه‌ها از حافظهٔ همین مرورگر پاک شوند؟")) return;
  try {await update(()=>({chats:[],links:[],snapshot:null}));notice("داده‌های واردشده پاک شدند.");}
  catch(error) {notice(error.message,true);}
};

try {
  database=await openDatabase();
  state=await databaseState()||state;
} catch { notice("حافظهٔ محلی مرورگر در دسترس نیست. واردکردن فایل در این حالت ذخیره نمی‌شود.",true); }
el("status").textContent="پردازش در مرورگر";
el("windows").hidden=local;
el("setup-local").hidden=local;
el("data-setup-copy").textContent=local
  ? "پایشگر لاگ‌های موجود ویندوز را می‌خواند. برای تحلیل متن ChatGPT، خروجی رسمی آن را وارد کن."
  : "برای دیدن دادهٔ واقعی، خروجی ChatGPT یا گزارش Codex را وارد کن. گزارش Codex از منوی «داده‌ها و فایل‌ها» در پایشگر ویندوز قابل دریافت است.";
syncProjects();render();
void refresh();
setInterval(()=>{if (local && !document.hidden) void refresh();},12000);
