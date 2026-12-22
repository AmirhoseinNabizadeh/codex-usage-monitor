import {countTokens} from "gpt-tokenizer/encoding/o200k_base";

const editorSelector = "#prompt-textarea, textarea[data-testid='prompt-textarea'], [contenteditable='true'][data-testid='prompt-textarea']";
const sendSelector = "button[data-testid='send-button']";
const number = new Intl.NumberFormat("fa");
const tokenOptions = {disallowedSpecial:new Set()};
let settings = {limit:2000,confirmSend:true};
let timer;
let meter;
let last;
let measured;
let allowed = null;

function composer() {
  const fields = [...document.querySelectorAll(editorSelector)];
  return fields.find(field=>field.getClientRects().length && (field.isContentEditable || field instanceof HTMLTextAreaElement));
}

function measure(field) {
  const draft = field instanceof HTMLTextAreaElement ? field.value : field.innerText;
  if (draft !== last) {
    last=draft;
    measured=draft.length>120000 ? null : countTokens(draft,tokenOptions);
  }
  return measured;
}

function wording(total) {
  if (total === null) return "پیش‌نویس برای شمارش سریع خیلی بلند است.";
  const remaining=total>settings.limit?"پرامپت از سقف تعیین‌شده بلندتر است.":"توکن تخمینی متن";
  return remaining+" · "+number.format(total)+" / "+number.format(settings.limit);
}

function report() {
  const field=composer();
  if (!field) {
    meter?.remove();
    last=measured=allowed=null;
    return;
  }
  if (!meter) {
    meter=document.createElement("div");
    meter.className="taraz-prompt-meter";
    meter.setAttribute("role","status");
  }
  const anchor=field.closest("form") || field.parentElement;
  if (anchor.nextElementSibling!==meter) anchor.after(meter);
  const total=measure(field);
  meter.dataset.warning=String(total===null || total>settings.limit);
  const label=wording(total);
  if (meter.textContent!==label) meter.textContent=label;
}

function queue() {
  if (timer!==undefined) return;
  timer=setTimeout(()=>{timer=undefined;report();},100);
}

function beforeSend(event, field) {
  if (!field || !settings.confirmSend) return;
  const total=measure(field);
  if (total!==null && total<=settings.limit) return;
  if (allowed && allowed.draft===last && Date.now()-allowed.at<500) return;
  if (window.confirm(wording(total)+"\n\nهمین پیش‌نویس ارسال شود؟")) {
    allowed={draft:last,at:Date.now()};
  } else {
    event.preventDefault();
    event.stopImmediatePropagation();
    report();
  }
}

document.addEventListener("input",event=>{
  if (event.target instanceof Element && event.target.closest(editorSelector)) queue();
},true);
document.addEventListener("focusin",event=>{
  if (event.target instanceof Element && event.target.closest(editorSelector)) queue();
},true);
document.addEventListener("keydown",event=>{
  if (event.key!=="Enter" || event.isComposing || event.keyCode===229 || event.shiftKey || event.altKey ||
      event.ctrlKey || event.metaKey || !(event.target instanceof Element) || !event.target.closest(editorSelector)) return;
  const field=composer();
  const send=(field?.closest("form")||document).querySelector(sendSelector);
  if (send && !send.disabled && send.getAttribute("aria-disabled")!=="true") beforeSend(event,field);
},true);
document.addEventListener("click",event=>{
  if (!(event.target instanceof Element)) return;
  const button=event.target.closest(sendSelector);
  if (button && !button.disabled && button.getAttribute("aria-disabled")!=="true") beforeSend(event,composer());
},true);

new MutationObserver(records=>{
  if (records.some(record=>record.target!==meter && !meter?.contains(record.target))) queue();
}).observe(document.body,{childList:true,subtree:true});
chrome.storage.local.get(settings).then(values=>{ settings=values;queue(); }).catch(()=>{});
chrome.storage.onChanged.addListener((changes,area)=>{
  if (area!=="local") return;
  if (changes.limit) settings.limit=changes.limit.newValue ?? 2000;
  if (changes.confirmSend) settings.confirmSend=changes.confirmSend.newValue ?? true;
  queue();
});
report();
