const el = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("fa",{maximumFractionDigits:0});
const percent = new Intl.NumberFormat("fa",{style:"percent",maximumFractionDigits:0});
const active = new Set(["starting","running","stopping"]);
const names = {starting:"در حال راه‌اندازی",running:"در حال اجرا",stopping:"در انتظار تأیید توقف",completed:"پایان یافت",interrupted:"متوقف شد",failed:"اجرا ناموفق بود"};
const key = "taraz-codex-daily-budget";

function usageLabel(actual, limit) {
  if (actual === null) return "هنوز توکنی برای این بازه گزارش نشده.";
  const value = number.format(actual)+" توکن";
  if (!limit) return value+" · بدون بودجه";
  const fraction=actual/limit;
  const status=fraction>=1?"به حد بودجه رسید":fraction>=.8?"نزدیک بودجه":"در محدودهٔ بودجه";
  return value+" از "+number.format(limit)+" · "+percent.format(fraction)+" · "+status;
}

function meter(id, actual, limit) {
  const bar=el(id);
  bar.hidden=actual===null || !limit;
  if (!bar.hidden) {
    bar.max=limit;
    bar.value=Math.min(actual,limit);
    bar.dataset.level=actual>=limit?"limit":actual>=limit*.8?"near":"normal";
  }
}

function threshold(actual,limit) {
  return actual===null || !limit || actual<limit*.8 ? "" : actual>=limit ? "limit" : "near";
}

export function setupControls({local, todayUsage}) {
  let run=null;
  let loading=false;
  let action=false;
  let revision=0;
  let daily=null;
  let dailyAlert="";
  let runAlert="";
  function notify(label) {
    el("budget-alert-text").textContent=label;
    el("budget-alert").hidden=false;
  }
  el("budget-alert-close").onclick=()=>{ el("budget-alert").hidden=true; };
  const dailyInput=el("daily-budget");
  el("manage-local").hidden=!local;
  el("manage-online").hidden=local;
  try {
    const value=Number(localStorage.getItem(key));
    daily=Number.isSafeInteger(value) && value>0 && value<=1e9 ? value : null;
    dailyInput.value=daily ?? "";
  } catch {}

  function updateDaily() {
    const actual=todayUsage();
    const line=usageLabel(actual,daily);
    if (el("daily-status").textContent!==line) el("daily-status").textContent=line;
    meter("daily-meter",actual,daily);
    const level=threshold(actual,daily);
    const alertKey=level ? new Date().toISOString().slice(0,10)+"/"+daily+"/"+level : "";
    if (alertKey && alertKey!==dailyAlert) notify("بودجهٔ روزانهٔ Codex · "+line);
    dailyAlert=alertKey;
  }

  el("daily-form").addEventListener("submit",event=>{
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const next=dailyInput.value ? Number(dailyInput.value) : null;
    try {
      if (next===null) localStorage.removeItem(key);
      else localStorage.setItem(key,String(next));
      daily=next;updateDaily();
      el("daily-notice").textContent=next?"بودجه در این مرورگر ذخیره شد.":"بودجه برداشته شد.";
    } catch { el("daily-notice").textContent="ذخیره در این مرورگر در دسترس نیست."; }
  });

  function showState(report) {
    run=report.run;
    const running=Boolean(run && active.has(run.status));
    const starting=el("run-start");
    starting.disabled=action || running || !report.available;
    el("run-stop").hidden=!running;
    el("run-stop").disabled=action || run?.status==="stopping";
    el("run-feedback").hidden=!run;
    const label=report.available?"آمادهٔ اجرا":"Codex CLI در PATH این دستگاه پیدا نشد.";
    const reason=run?.reason==="budget"?" · توقف بر اساس بودجه":run?.reason==="user"?" · درخواست توقف کاربر":"";
    const line=run?(names[run.status] || "وضعیت نامشخص")+" · "+run.folder+reason:label;
    if (el("run-status").textContent!==line) el("run-status").textContent=line;
    if (run) {
      const usage=usageLabel(run.tokens,run.budget);
      if (el("run-usage").textContent!==usage) el("run-usage").textContent=usage;
      meter("run-meter",run.tokens,run.budget);
      const level=threshold(run.tokens,run.budget);
      const alertKey=level ? run.id+"/"+level : "";
      if (alertKey && alertKey!==runAlert) notify("بودجهٔ اجرای Codex · "+usage);
      runAlert=alertKey;
      const output=el("run-output");
      output.hidden=!run.output;
      if (output.textContent!==run.output) output.textContent=run.output;
      const error=el("run-error");
      if (error.textContent!==(run.error || "")) error.textContent=run.error || "";
    }
  }

  async function request(path, payload) {
    const options=payload===undefined ? {cache:"no-store"} : {
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
    };
    const response=await fetch(path,options);
    const data=await response.json();
    if (!response.ok) throw new Error(data.error || "درخواست انجام نشد.");
    return data;
  }

  async function poll() {
    if (loading || action) return;
    loading=true;
    const started=revision;
    try { const state=await request("/api/runs"); if (started===revision) showState(state); }
    catch { if (started===revision) el("run-status").textContent="ارتباط با پایشگر محلی برقرار نیست."; }
    finally { loading=false; }
  }

  async function change(path, payload, done) {
    if (action) return;
    revision+=1;
    action=true;
    el("run-start").disabled=true;
    el("run-stop").disabled=true;
    el("run-notice").textContent="";
    try {
      const report=await request(path,payload);
      done?.();
      action=false;
      showState(report);
    } catch (error) { el("run-notice").textContent=error.message; }
    finally { action=false;void poll(); }
  }

  if (local) {
    el("run-form").addEventListener("submit",event=>{
      event.preventDefault();
      if (!event.currentTarget.reportValidity()) return;
      const input=el("run-budget");
      const autoStop=el("run-autostop").checked;
      if (autoStop && !input.value) {
        el("run-notice").textContent="برای توقف خودکار بودجهٔ این اجرا را وارد کن.";
        input.focus();
        return;
      }
      void change("/api/runs/start",{cwd:el("run-folder").value.trim(),prompt:el("run-prompt").value,
        budget:input.value ? Number(input.value):null,autoStop,writable:el("run-write").checked},
      ()=>{ el("run-prompt").value=""; });
    });
    el("run-stop").onclick=()=>{ if (run) void change("/api/runs/stop",{id:run.id}); };
    void poll();
    setInterval(()=>{ if (!document.hidden) void poll(); },1000);
    document.addEventListener("visibilitychange",()=>{ if (!document.hidden) void poll(); });
  }

  function folders(paths) {
    if (!local) return;
    const datalist=el("known-folders");
    const clean=[...new Set(paths.filter(Boolean))];
    datalist.replaceChildren(...clean.map(path=>new Option(path)));
  }

  return {updateDaily,folders};
}
