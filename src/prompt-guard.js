import {countTokens} from "gpt-tokenizer/encoding/o200k_base";

const editorSelector = "#prompt-textarea, [data-testid='prompt-textarea'], [role='textbox'][contenteditable='true']:is([aria-label='Ask ChatGPT'],[aria-label='از ChatGPT بپرس'])";
const sendSelector = "button:is([data-testid='send-button'],[aria-label='Send'],[aria-label='Send prompt'],[aria-label='ارسال'],[aria-label='ارسال پیام'])";
const number = new Intl.NumberFormat("fa");
const tokenOptions = {disallowedSpecial:new Set()};
let settings = {limit:2000,confirmSend:true};
let timer, meter, last, measured, pending, approvedButton;
let canceled = false;
const status = globalThis.tarazGuardStatus ?? {stage:"bootstrap",editor:false,guard:false,error:""};

function editors() {
  return [...document.querySelectorAll(editorSelector)].filter(field =>
    field.getClientRects().length && (field.isContentEditable || field instanceof HTMLTextAreaElement));
}

function matchingSend(field) {
  for (let parent=field.parentElement; parent && parent!==document.body; parent=parent.parentElement) {
    const buttons = [...parent.querySelectorAll(sendSelector)].filter(button=>button.getClientRects().length);
    if (buttons.length || parent.matches("form, main")) return buttons.length===1 ? buttons[0] : null;
  }
  return null;
}

function measure(field) {
  const draft = field instanceof HTMLTextAreaElement ? field.value : field.innerText;
  if (draft !== last) {
    last=draft;
    measured=!draft.trim() ? 0 : draft.length>120000 ? null : countTokens(draft,tokenOptions);
    canceled=false;
  }
  return measured;
}

function wording(total) {
  if (total === null) return "پیش‌نویس برای شمارش سریع خیلی بلند است.";
  const headline=total>settings.limit?"پرامپت از سقف تعیین‌شده بلندتر است.":"توکن تخمینی متن";
  return headline+" · "+number.format(total)+" / "+number.format(settings.limit);
}

function report() {
  const fields=editors();
  const field=fields.find(item=>item.contains(document.activeElement)) || fields.at(-1);
  status.editor=Boolean(field);
  status.guard=Boolean(field && settings.confirmSend && matchingSend(field));
  if (!field) {
    meter?.remove();
    last=measured=null;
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
  meter.dataset.guard=String(status.guard);
  const label=wording(total)+(canceled?" · ارسال لغو شد.":"");
  if (meter.textContent!==label) meter.textContent=label;
}

function queue() {
  if (timer!==undefined) return;
  timer=setTimeout(()=>{
    timer=undefined;
    try {report();status.error="";}
    catch(error) {status.error=error instanceof Error ? error.name : "RenderError";}
  },100);
}

function enabled(button) {
  return button && !button.disabled && button.getAttribute("aria-disabled")!=="true";
}

function finish(send) {
  const {dialog,field,button,draft}=pending;
  pending=null;
  dialog.close();
  dialog.remove();
  if (!send) {
    canceled=true;
    report();
    field.focus();
    return;
  }
  if (!field.isConnected || !button.isConnected || matchingSend(field)!==button ||
      !enabled(button)) return;
  measure(field);
  if (last!==draft) return;
  approvedButton=button;
  try { button.click(); } finally { approvedButton=null; }
}

function beforeSend(event, field, button) {
  if (!event.cancelable || approvedButton===button || !settings.confirmSend) return;
  const total=measure(field);
  if (total!==null && total<=settings.limit) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (pending) return;
  const dialog=document.createElement("dialog");
  dialog.className="taraz-send-dialog";
  const title=document.createElement("h2");
  title.textContent="هشدار تراز توکن";
  title.id="taraz-send-title";
  dialog.setAttribute("aria-labelledby",title.id);
  const description=document.createElement("p");
  description.textContent=wording(total)+" همین پیش‌نویس ارسال شود؟";
  const actions=document.createElement("div");
  for (const [label,send] of [["لغو",false],["ارسال پیش‌نویس",true]]) {
    const action=document.createElement("button");
    action.type="button";
    action.textContent=label;
    action.autofocus=!send;
    action.onclick=()=>finish(send);
    actions.append(action);
  }
  dialog.append(title,description,actions);
  dialog.addEventListener("cancel",event=>{event.preventDefault();finish(false);});
  pending={dialog,field,button,draft:last};
  document.body.append(dialog);
  dialog.showModal();
}

for (const name of ["input","focusin","paste","compositionend"]) {
  window.addEventListener(name,event=>{
    if (event.target instanceof Element && event.target.closest(editorSelector)) queue();
  },true);
}
window.addEventListener("keydown",event=>{
  if (event.key!=="Enter" || event.isComposing || event.keyCode===229 || event.shiftKey || event.altKey ||
      event.ctrlKey || event.metaKey || !(event.target instanceof Element)) return;
  const field=event.target.closest(editorSelector);
  if (!field || !editors().includes(field)) return;
  const button=matchingSend(field);
  if (enabled(button)) beforeSend(event,field,button);
},true);
window.addEventListener("click",event=>{
  if (!(event.target instanceof Element)) return;
  const button=event.target.closest(sendSelector);
  if (!enabled(button)) return;
  const field=editors().find(editor=>matchingSend(editor)===button);
  if (field) beforeSend(event,field,button);
},true);
window.addEventListener("submit",event=>{
  const button=event.submitter;
  if (!enabled(button) || !button.matches(sendSelector)) return;
  const field=editors().find(editor=>matchingSend(editor)===button);
  if (field) beforeSend(event,field,button);
},true);

function start() {
  const root=document.documentElement;
  if (!root) return;
  new MutationObserver(records=>{
    if (records.some(record=>record.target!==meter && !meter?.contains(record.target))) queue();
  }).observe(root,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:["aria-label","data-testid","contenteditable"]});
  status.stage="running";
  root.dataset.tarazGuardStage=status.stage;
  queue();
}
if (document.documentElement) start();
else document.addEventListener("DOMContentLoaded",start,{once:true});
window.addEventListener("pageshow",queue);
try {
  chrome.storage.local.get(settings).then(values=>{settings=values;queue();}).catch(()=>{});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area!=="local") return;
    if (changes.limit) settings.limit=changes.limit.newValue ?? 2000;
    if (changes.confirmSend) settings.confirmSend=changes.confirmSend.newValue ?? true;
    queue();
  });
} catch {
  // The prompt guard can still use its safe default threshold when storage is unavailable.
}
