// Appended to the production app module only inside the standalone demo.
// Its normal state-message handler, rendering code and form handlers remain in use.
connected = true;
call = {update(){},close(){},peers:new Map(),hasChatListeners:()=>false};
connect({type:'demo'});
sfx.enabled = false;
announcer.enabled = false;
renderSoundControls();
{
  $('openBroadcast').onclick=()=>parent.demoBroadcast(window);
  $('verifyPeople').onclick=()=>notice('端末の確認番号は実際の入村時に表示されます。');
  document.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(b && b.textContent.includes('招待リンクをコピー')){
      e.preventDefault();e.stopImmediatePropagation();notice('デモの七人はすでに入村しています。');
    }
  },true);
}
window.demoRender = function(v, now, tab) {
  Date.now=()=>now;
  socket.onmessage({data:JSON.stringify({type:'state',state:v})});
  if(tab) nav(tab);
};
window.demoNotice = message => notice(message);
window.demoPreviewMessage = (from, kind, text) => {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  nav('all');
  addLocalChat(from, kind, text);
  // Only this preview iframe keeps the bubble visible after keyboard focus moves away.
  $('chatNotice').onblur = null;
  clearTimeout(chatNoticeTimer);
};
window.demoLocate = (tab, id) => {
  nav(tab);
  const target=$(id);
  if(!target) return;
  const details=target.closest('details');
  if(details) details.open=true;
  target.scrollIntoView({block:'center'});
};
window.demoTab = () => activeTab;
parent.demoReady(window);
