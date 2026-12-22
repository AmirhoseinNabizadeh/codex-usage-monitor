import {calendarDay, rankUsage, usageSignals, measureWindow, compareWindows, scopeRows} from "./analysis.js";

const el = (id) => document.getElementById(id);
const fa = new Intl.NumberFormat("fa",{maximumFractionDigits:1});
const percent = new Intl.NumberFormat("fa",{style:"percent",maximumFractionDigits:1});
const ratio = new Intl.NumberFormat("fa",{style:"percent",maximumFractionDigits:1,signDisplay:"exceptZero"});
const show = (v) => v === null ? "—" : fa.format(v);
const sources = {codex:"Codex · ثبت‌شده در لاگ",chatgpt:"ChatGPT · تخمین متن"};
const goalTypes = {all:"کل داده‌های منبع",project:"یک پروژه",chat:"یک چت"};
const blankScope = {kind:"all",id:""};
const dayLabel = (date) => new Date(date).toISOString().slice(0,10);

function text(tag, value, css) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (css) element.className = css;
  return element;
}

function button(label, fn) {
  const node=text("button",label);
  node.type="button";
  node.onclick=fn;
  return node;
}

function advice(signal, source) {
  const share = signal.share === undefined ? "" : percent.format(signal.share);
  switch (signal.kind) {
    case "concentration": return [signal.row.name+"، "+share+" از توکن‌های این نمای "+(source==="codex"?"Codex":"ChatGPT"),
      "یک نوع کار پرتکرار همین پروژه را انتخاب کن. یک تغییر کوچک انجام بده و نتیجه را در همین پروژه بسنج."];
    case "uncached": return [fa.format(signal.value)+" توکن ورودی بدون کش ("+share+" از ورودی)",
      "برای اجرای بعد، خروجی تست را به خطاهای مرتبط و ارجاع فایل و خط محدود کن. بعد ورودی بدون کش را مقایسه کن."];
    case "cached": return [share+" ورودی از کش خوانده شده",
      "ابتدا کارهای تکرارشونده را با خروجی کوتاه‌تر ابزارها امتحان کن. در مقایسه، ورودی بدون کش را کنار جمع کل ببین."];
    case "output": return [share+" از توکن‌های ثبت‌شده خروجی است",
      "در کارهای مشابه، پاسخ نهایی را به تغییرات، نتیجهٔ تست و موارد باقی‌مانده محدود کن. خروجی را همراه با نتیجهٔ تست بررسی کن."];
    case "assistant": return [share+" از برآورد متن مربوط به پاسخ دستیار است",
      "برای درخواست‌های مشابه قالب پاسخ کوتاه بگذار، مثلاً ۳ نکته و یک اقدام بعدی. کفایت جواب و اندازهٔ متن پاسخ را کنار هم بسنج."];
    case "long-chat": return [signal.row.name+" در "+fa.format(signal.row.activeDays)+" روز متن ثبت‌شده دارد",
      "یک کار مشابه را در گفتگوی تازه با خلاصهٔ کوتاه ادامه بده. کیفیت جواب و برآورد متن را با روش قبلی مقایسه کن."];
    case "codex-baseline": return ["از یک چت پرمصرف شروع کن",
      "در اجرای مشابه فقط فایل‌های مربوط و خروجی‌های ضروری را وارد کن. یک نتیجهٔ قابل بررسی مثل گذر تست را ثبت کن."];
    default: return ["از یک چت با متن زیاد شروع کن",
      "یک نمونه درخواست تکراری را با پیوست‌های متنی مرتبط‌تر و قالب پاسخ مشخص انجام بده. اندازهٔ متن و کیفیت پاسخ را مقایسه کن."];
  }
}

function renderRank(list, rows, total, select) {
  list.replaceChildren();
  if (!rows.length) {
    list.append(text("li","داده‌ای در این بازه نیست.","analysis-muted"));
    return;
  }
  for (const row of rows.slice(0,5)) {
    const li=document.createElement("li");
    const selectRow=button(row.name,()=>select(row));
    selectRow.title=row.projectName || row.name;
    const quantity=text("span",fa.format(row.total)+" · "+percent.format(row.total/total),"rank-quantity");
    li.append(selectRow,quantity);
    list.append(li);
  }
}

function cells(tbody, rows) {
  tbody.replaceChildren();
  for (const [label,before,after,delta] of rows) {
    const tr=tbody.insertRow();
    const th=text("th",label);
    th.scope="row";
    tr.append(th);
    for (const value of [before,after,delta]) tr.insertCell().textContent=value;
  }
}

function resultRows(experiment) {
  const {source,before,after}=experiment;
  const result=compareWindows(before,after);
  const diff=(a,b) => a === null || b === null ? "—" : (b-a>0?"+":"")+fa.format(b-a);
  return [
    ["توکن کل",show(before.total),show(after.total),diff(before.total,after.total)],
    [source==="codex"?"ورودی بدون کش":"برآورد متن دستیار",show(before.auxiliary),show(after.auxiliary),diff(before.auxiliary,after.auxiliary)],
    ["روزهای دارای داده / طول بازه",fa.format(before.activeDays)+" / "+fa.format(before.days),fa.format(after.activeDays)+" / "+fa.format(after.days),"—"],
    ["توکن در هر روز تقویمی",...result.daily.map(show),result.dailyChange===null?"—":ratio.format(result.dailyChange)],
    ["توکن در هر کار تکمیل‌شده",...result.tasks.map(show),result.taskChange===null?"—":ratio.format(result.taskChange)]
  ];
}

function renderResult(experiment) {
  const wrap=text("div","","table-scroll");
  const table=document.createElement("table");
  const head=table.createTHead().insertRow();
  for (const title of ["معیار","قبل","بعد","تغییر"]) {
    const th=text("th",title);th.scope="col";head.append(th);
  }
  cells(table.createTBody(),resultRows(experiment));
  wrap.append(table);
  if (!experiment.before.activeDays || !experiment.after.activeDays) {
    wrap.append(text("p","در بازهٔ بدون رکورد، مقدار ناموجود نمایش داده می‌شود.","analysis-muted"));
  }
  if (!experiment.before.tasks || !experiment.after.tasks) {
    wrap.append(text("p","برای مقایسه به‌ازای کار، تعداد کارهای تکمیل‌شدهٔ هر دو بازه را وارد کن.","analysis-muted"));
  }
  return wrap;
}

export function setupInsights({rowsFor, range, records, save}) {
  const analysisSource=el("analysis-source");
  const compareSource=el("comparison-source");
  const kind=el("comparison-kind");
  const target=el("comparison-target");
  const form=el("comparison-form");
  const result=el("comparison-result");
  let preview=null;
  let editing=null;
  let renderedRecords;

  function targets(preselect) {
    const previous=preselect ?? target.value;
    const rows=rowsFor(compareSource.value || "codex");
    const options=new Map();
    if (kind.value==="project") for (const row of rows) options.set(row.project,row.projectName);
    if (kind.value==="chat") for (const row of rows) options.set(row.id,row.title);
    if (editing?.scope.kind===kind.value && previous===editing.scope.id && !options.has(previous)) {
      options.set(previous,editing.scope.name);
    }
    target.replaceChildren(new Option(kind.value==="all"?"کل داده‌ها":"انتخاب کن",""));
    for (const [value,label] of [...options].sort(([,a],[,b])=>a.localeCompare(b,"fa"))) target.add(new Option(label,value));
    target.hidden=kind.value==="all";
    target.required=kind.value!=="all";
    if (options.has(previous)) target.value=previous;
  }

  function setDefaults() {
    const {from,to} = range();
    const last = calendarDay(to || dayLabel(Date.now() - 86400000)) ?? Date.now() - 86400000;
    const cut = last - 7*86400000;
    const defaults = {afterFrom:dayLabel(cut+86400000),afterTo:dayLabel(last),
      beforeFrom:from && from<=dayLabel(cut) ? from : dayLabel(cut-6*86400000),beforeTo:dayLabel(cut)};
    for (const [key,value] of Object.entries(defaults)) if (!el(key).value) el(key).value=value;
  }

  function begin(source, scope=blankScope) {
    editing=null;
    preview=null;
    result.replaceChildren();
    el("comparison-save").disabled=true;
    el("comparison-title").value="";
    el("comparison-note").value="";
    el("comparison-error").textContent="";
    el("beforeTasks").value="";
    el("afterTasks").value="";
    compareSource.disabled=false;
    kind.disabled=false;
    target.disabled=false;
    for (const id of ["beforeFrom","beforeTo","beforeTasks"]) el(id).disabled=false;
    compareSource.value=source;
    kind.value=scope.kind;
    targets(scope.id);
    setDefaults();
    el("comparison-editing").textContent="";
    el("comparison").open=true;
  }

  function refresh() {
    const filter=range();
    const source=analysisSource.value;
    const rows=rowsFor(source);
    const filtered=filter.project ? rows.filter(row=>row.project===filter.project) : rows;
    const ranking=rankUsage(filtered,source,filter.from,filter.to);
    const choose=(scopeKind)=>(row)=>{
      begin(source,{kind:scopeKind,id:row.id});
      el("comparison-title").focus();
    };
    renderRank(el("rank-projects"),ranking.projects,ranking.totals.total,choose("project"));
    renderRank(el("rank-chats"),ranking.chats,ranking.totals.total,choose("chat"));
    const tips=el("usage-advice");
    tips.replaceChildren();
    const signals=usageSignals(ranking,source);
    if (!signals.length) tips.append(text("p","برای دریافت پیشنهاد، داده‌ای از این منبع وارد کن یا فیلتر بازه را تغییر بده.","analysis-muted"));
    for (const signal of signals) {
      const item=text("article","","analysis-tip");
      const [title,body]=advice(signal,source);
      item.append(text("h3",title),text("p",body));
      tips.append(item);
    }
    targets();
    renderSaved();
  }

  function readWindow(prefix) {
    const field=el(prefix+"Tasks");
    return {from:el(prefix+"From").value,to:el(prefix+"To").value,
      tasks:field.value ? Number(field.value) : null};
  }

  function calculate() {
    const source=compareSource.value;
    const scope=editing?.scope || {kind:kind.value,id:kind.value==="all"?"":target.value,
      name:kind.value==="all"?goalTypes.all:target.selectedOptions[0]?.textContent};
    const beforeRange=readWindow("before");
    const afterRange=readWindow("after");
    if (!form.reportValidity()) return;
    if (beforeRange.to >= afterRange.from) throw new Error("بازهٔ «بعد» باید پس از پایان بازهٔ «قبل» شروع شود.");
    const scoped=scopeRows(rowsFor(source),scope);
    const before=editing?.before || measureWindow(scoped,source,beforeRange);
    const after=measureWindow(scoped,source,afterRange);
    return {id:editing?.id || crypto.randomUUID(),source,scope,before,after,
      name:el("comparison-title").value.trim(),note:el("comparison-note").value.trim()};
  }

  function showPreview() {
    try {
      const data=calculate();
      if (!data) return;
      if (!data.name) throw new Error("برای تغییر یک عنوان بنویس.");
      preview=data;
      result.replaceChildren(renderResult(data));
      el("comparison-save").disabled=false;
      el("comparison-error").textContent="";
    } catch (error) {
      preview=null;
      result.replaceChildren();
      el("comparison-save").disabled=true;
      el("comparison-error").textContent=error.message;
    }
  }

  function openSaved(item) {
    begin(item.source,item.scope);
    editing=item;
    el("comparison-title").value=item.name;
    el("comparison-note").value=item.note;
    for (const [prefix,window] of [["before",item.before],["after",item.after]]) {
      el(prefix+"From").value=window.from;
      el(prefix+"To").value=window.to;
      el(prefix+"Tasks").value=window.tasks ?? "";
    }
    for (const input of [compareSource,kind,target,el("beforeFrom"),el("beforeTo"),el("beforeTasks")]) input.disabled=true;
    targets(item.scope.id);
    el("comparison-editing").textContent="خط مبنای ذخیره‌شده ثابت می‌ماند. می‌توانی بازهٔ بعد را دوباره بسنجی.";
    el("comparison-error").textContent="";
    result.replaceChildren(renderResult(item));
    el("comparison-title").focus();
  }

  function renderSaved() {
    const items=records();
    if (items === renderedRecords) return;
    renderedRecords=items;
    const list=el("comparison-history");
    list.replaceChildren();
    el("comparison-saved-section").hidden=!items.length;
    for (const item of [...items].reverse()) {
      const entry=text("details","","comparison-entry");
      const summary=text("summary",item.name);
      const meta=text("p",sources[item.source]+" · "+item.scope.name+" · "+item.before.from+
        " تا "+item.before.to+" / "+item.after.from+" تا "+item.after.to,"analysis-muted");
      entry.append(summary,meta,renderResult(item));
      if (item.note) entry.append(text("p",item.note,"analysis-note"));
      entry.append(button("بازسنجی بازهٔ بعد",()=>openSaved(item)));
      list.append(entry);
    }
  }

  analysisSource.onchange=refresh;
  compareSource.onchange=()=>targets("");
  kind.onchange=()=>targets("");
  el("comparison").addEventListener("toggle",()=>{if(el("comparison").open)setDefaults();});
  el("comparison-new").onclick=()=>begin(analysisSource.value);
  form.addEventListener("input",()=>{
    preview=null;
    result.replaceChildren();
    el("comparison-save").disabled=true;
    el("comparison-error").textContent="";
  });
  form.addEventListener("submit",event=>{event.preventDefault();showPreview();});
  el("comparison-save").onclick=async()=>{
    if (!preview) return;
    const data=preview;
    el("comparison-save").disabled=true;
    try {
      await save(data);
      el("comparison-error").textContent="مقایسه در همین مرورگر ذخیره شد.";
    } catch (error) {
      el("comparison-error").textContent="ذخیرهٔ مقایسه انجام نشد.";
      el("comparison-save").disabled=false;
    }
  };
  return {refresh};
}
