(() => {
  const version=chrome.runtime.getManifest().version;
  const report={version,stage:"bootstrap",editor:false,guard:false,error:""};
  function publish() {
    const root=document.documentElement;
    if (root) root.dataset.tarazGuardVersion=version;
  }
  globalThis.tarazGuardStatus=report;
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (sender.id===chrome.runtime.id && message?.type==="taraz-execution-status") reply({...report});
  });
  if (document.documentElement) publish();
  else document.addEventListener("DOMContentLoaded",publish,{once:true});
})();
