const form=document.querySelector("form");
const limit=document.getElementById("limit");
const confirmSend=document.getElementById("confirm");
const status=document.getElementById("status");
const pageStatus=document.getElementById("page-status");
const version=chrome.runtime.getManifest().version;
document.getElementById("reload-extension").onclick=()=>chrome.runtime.reload();

async function checkPage() {
  try {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const page=await chrome.tabs.sendMessage(tab.id,{type:"taraz-execution-status"});
    let message="کادر پیام پیدا نشد.";
    if (page.stage!=="running") message="شمارشگر هنوز راه‌اندازی نشده.";
    else if (page.error) message="رسم شمارشگر با خطای "+page.error+" روبه‌رو شد.";
    else if (page.guard) message="شمارشگر و هشدار ارسال فعال‌اند.";
    else if (page.editor) message="کادر پیام پیدا شد. هشدار ارسال فعال نیست.";
    pageStatus.textContent=version+" · "+message;
  } catch {
    pageStatus.textContent=version+" · افزونه در این تب پاسخی نداد. ChatGPT را در همین پنجره تازه کنید.";
  }
}
void checkPage();
chrome.storage.local.get({limit:2000,confirmSend:true}).then(settings=>{
  limit.value=settings.limit;
  confirmSend.checked=settings.confirmSend;
}).catch(()=>{status.textContent="خواندن تنظیمات انجام نشد.";});
form.onsubmit=async event=>{
  event.preventDefault();
  if (!form.reportValidity()) return;
  try {
    await chrome.storage.local.set({limit:Number(limit.value),confirmSend:confirmSend.checked});
    status.textContent="ذخیره شد.";
  } catch { status.textContent="ذخیره انجام نشد."; }
};
