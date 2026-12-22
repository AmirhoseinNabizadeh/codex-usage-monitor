const form=document.querySelector("form");
const limit=document.getElementById("limit");
const confirmSend=document.getElementById("confirm");
const status=document.getElementById("status");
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
