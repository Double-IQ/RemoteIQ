const $=s=>document.querySelector(s);function openSettings(){const page=$("#dlg");page.hidden=false;page.classList.add("active");$(".shell").hidden=true;window.scrollTo(0,0)}function closeSettings(){const page=$("#dlg");page.hidden=true;page.classList.remove("active");$(".shell").hidden=false;window.scrollTo(0,0)}let ws=null,wsControl=null,controlReady=false,reconnectTimer=null,reconnectAttempts=0;const reconnectDelays=[1500,3000,6000,12000,30000];function scheduleReconnect(targetIP){if(reconnectTimer||reconnectAttempts>=reconnectDelays.length||localStorage.getItem("riq-last-good-ip")!==targetIP)return;const delay=reconnectDelays[reconnectAttempts++];setStatus("Connection lost — retrying in "+Math.round(delay/1000)+"s…");reconnectTimer=setTimeout(()=>{reconnectTimer=null;if(($("#tvip").value.trim()||"")!==targetIP)return;connect(true)},delay)}const status=$(".status"),statusText=$("#status"),led=$("#led");let ip=localStorage.getItem("riq-ip")||"";$("#tvip").value=ip;const defaults=[{name:"Netflix",icon:"🎬",id:"Netflix"},{name:"YouTube",icon:"▶️",id:"YouTube"},{name:"Prime Video",icon:"📺",id:"Amazon"},{name:"Shortcut 4",icon:"＋",id:""}];let shortcuts=JSON.parse(localStorage.getItem("riq-apps")||"null")||defaults;shortcuts.forEach(a=>{if(["Netflix","YouTube","Amazon"].includes(a.id))a.id="";});localStorage.setItem("riq-apps",JSON.stringify(shortcuts));let discoveredApps=[];let appScanTimer=null;let macros=JSON.parse(localStorage.getItem("riq-macros")||"[]");if(!Array.isArray(macros))macros=[];let macroRunning=false;let editingMacroIndex=-1;let samsungLanFallbackTried=false;let diagnosticState="Not started";let diagnosticError="";let diagnosticUpdated="";let activeSocketIP="not started";let lastSocketEvent="none";let socketCloseCode="none";let socketCloseReason="none";let socketEverOpened=false;let tlsProbeState="Not tested";let socketAuthTokenIncluded=false;let tokenImportStatus="Not imported";function setStatus(t,on=false){statusText.textContent=t;status.classList.toggle("online",on);diagnosticState=t;diagnosticUpdated=new Date().toISOString()}function showDiagnostics(){const standalone=window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;const details={mode:standalone?"Home Screen standalone":"Browser tab",origin:location.origin,protocol:location.protocol,secureContext:window.isSecureContext,hostname:location.hostname,ipField:$("#tvip").value.trim()||"empty",storedTVIP:localStorage.getItem("riq-ip")||"not set",savedTVAuthorisationTokenPresent:!!(localStorage.getItem("riq-token-"+($("#tvip").value.trim()||""))||localStorage.getItem("riq-token")),tvSpecificTokenPresent:!!localStorage.getItem("riq-token-"+($("#tvip").value.trim()||"")),globalTokenPresent:!!localStorage.getItem("riq-token"),webSocketAuthTokenIncluded:socketAuthTokenIncluded,tokenImportStatus,samsungLanFallbackTried,activeWebSocketTVIP:activeSocketIP,webSocketURL:activeSocketIP==="not started"?"not created":`wss://${activeSocketIP}:8002/api/v2/channels/samsung.remote.control`,lastSocketEvent,socketEverOpened, socketCloseCode,socketCloseReason,webSocketState:ws?["CONNECTING","OPEN","CLOSING","CLOSED"][ws.readyState]||ws.readyState:"not created",diagnosticStatus:diagnosticState,lastUpdate:diagnosticUpdated||"not yet",lastSocketError:diagnosticError||"none",tvHttpsProbe:tlsProbeState,serviceWorkerController:!!navigator.serviceWorker?.controller,userAgent:navigator.userAgent};const out=$("#connectionDiagnostics");if(out)out.textContent=Object.entries(details).map(([k,v])=>k+": "+v).join("\n")}async function testTVTLS(){const target=$("#tvip").value.trim();if(!target){tlsProbeState="Not run: enter the TV IP first";showDiagnostics();return}const probe=async host=>{let timer;try{const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("timeout")),7000)});const request=fetch("https://"+host+":8002/api/v2/?riq_probe="+Date.now(),{method:"GET",mode:"no-cors",cache:"no-store",credentials:"omit"});const response=await Promise.race([request,timeout]);return response.type==="opaque"?"handshake succeeded (opaque response)":"response "+response.type+" / HTTP "+response.status}catch(e){return e.message==="timeout"?"timed out after 7s":"failed before response (TLS/certificate or network)"}finally{clearTimeout(timer)}};tlsProbeState="Testing TV HTTPS on IP and Samsung.lan…";showDiagnostics();const ipResult=await probe(target);const lanResult=await probe("Samsung.lan");tlsProbeState="IP "+target+": "+ipResult+"; Samsung.lan: "+lanResult;showDiagnostics()}function safe(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}async function trySamsungLanFallback(targetIP){
 if(samsungLanFallbackTried)return false;
 if(($("#tvip").value.trim()||"")!==targetIP)return false;
 // Do not gate a WebSocket retry on fetch(): Safari's cross-origin no-cors
 // fetch can fail independently of the TV's WebSocket endpoint.
 samsungLanFallbackTried=true;
 setStatus("Retrying the TV WebSocket directly through Samsung.lan…");
 connect(false,"Samsung.lan");
 return true;
}
function connect(isRetry=false,hostOverride=""){
 if(!isRetry){if(reconnectTimer)clearTimeout(reconnectTimer);reconnectTimer=null;reconnectAttempts=0;if(!hostOverride)samsungLanFallbackTried=false}
 ip=$("#tvip").value.trim();
 if(!ip){setStatus("Enter TV IP address");return}
 const socketHost=hostOverride||ip;
 activeSocketIP=socketHost;
 localStorage.setItem("riq-ip",ip);
 try{
  if(ws)ws.close();
  if(wsControl)wsControl.close();
  wsControl=null;controlReady=false;
  const standaloneMode=window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;
  // Keep the Home Screen PWA identity separate from Safari tabs. Samsung may
  // associate authorisation with the client name as well as its saved token.
  const clientName="RemoteIQ";
  const encoded=btoa(clientName).replace(/=+$/,"");
  // Samsung issues a per-device authorisation token after the first approved connection.
  // Keep it per TV and present it on subsequent WebSocket handshakes.
  const tokenKey="riq-token-"+ip;
  const savedToken=localStorage.getItem(tokenKey)||localStorage.getItem("riq-token")||"";
  socketAuthTokenIncluded=!!savedToken;
  let opened=false,channelReady=false,failed=false;
  setStatus(savedToken?"Reconnecting with saved TV authorisation…":"Checking secure connection…");
  const tokenParam=savedToken?"&token="+encodeURIComponent(savedToken):"";
  ws=new WebSocket(`wss://${socketHost}:8002/api/v2/channels/samsung.remote.control?name=${encoded}${tokenParam}`);
  const socket=ws;
  const handshakeTimer=setTimeout(()=>{
   if(socket!==ws||channelReady||failed)return;
   failed=true;
   if(opened)setStatus("TV reached, but Samsung did not complete its remote handshake. Check TV remote-control permissions.");
   else setStatus("No secure WebSocket connection. Safari may be rejecting the TV certificate, or the TV/network is blocking port 8002.");
   try{socket.close()}catch{}
  },9000);
  ws.onopen=()=>{
   if(socket!==ws)return;
   opened=true;socketEverOpened=true;lastSocketEvent="open";diagnosticUpdated=new Date().toISOString();
   setStatus("Secure link opened — waiting for Samsung…");
  };
  function openControlSocket(){
   // Samsung's Standard app-launch API uses a separate control WebSocket at /api/v2.
   // It is independent of the remote-control socket used for keys and Remote launches.
   const controlTokenParam=savedToken?"&token="+encodeURIComponent(savedToken):"";
   const controlSocket=new WebSocket(`wss://${socketHost}:8002/api/v2?name=${encoded}${controlTokenParam}`);
   wsControl=controlSocket;
   controlSocket.onmessage=e=>{
    if(controlSocket!==wsControl)return;
    try{
     const message=JSON.parse(e.data);
     if(message.event==="ms.channel.connect")controlReady=true;
     if(message.result!==undefined&&message.id){
      if(message.error){setStatus("TV rejected app launch ("+(message.error.message||message.error.code||"unknown error")+")");}
      else if(message.result===true||message.result?.visible===true)setStatus("TV confirmed app launch",true);
      else setStatus("TV responded to the app request; launch status is not confirmed",true);
     }
     if(message.error&&message.id){
      // If Standard is unsupported for this app, retry once through Samsung's
      // established remote-channel launch event. The TV error confirms the
      // first method was rejected, so this does not issue two blind launches.
      if(ws&&ws.readyState===1){
       ws.send(JSON.stringify({method:"ms.channel.emit",params:{event:"ed.apps.launch",to:"host",data:{appId:message.id,action_type:"DEEP_LINK",metaTag:""}}}));
       setStatus("Standard launch was rejected; trying Samsung Remote launch…");
      }else setStatus("TV rejected app launch: "+(message.error.message||message.error.code||"unknown error"));
     }
    }catch{}
   };
   controlSocket.onerror=()=>{if(controlSocket===wsControl)controlReady=false};
   controlSocket.onclose=()=>{if(controlSocket===wsControl)controlReady=false};
  }
  ws.onmessage=e=>{
   if(socket!==ws)return;
   try{
    const m=JSON.parse(e.data);
    if(m.event==="ms.channel.connect"){
     channelReady=true;clearTimeout(handshakeTimer);reconnectAttempts=0;if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null}
     // Remember only a connection that Samsung has actually accepted.
     localStorage.setItem("riq-last-good-ip",ip);
     localStorage.setItem("riq-ip",ip);
     setStatus("Connected to Samsung TV",true);
     // Open the app-launch channel only after the remote-control channel is accepted.
     if(!wsControl||wsControl.readyState===WebSocket.CLOSED)openControlSocket();
    }
    if(m.event==="ms.channel.unauthorized"){
     clearTimeout(handshakeTimer);
     localStorage.removeItem(tokenKey);
     localStorage.removeItem("riq-token");
     setStatus("TV requires authorisation. Approve Remote-IQ once; the TV token will be saved for the next connection.");
    }
    if(m.event==="ed.installedApp.get"||m.event==="ed.edenTV.get"||m.event==="ed.edenApp.get"){
     clearTimeout(appScanTimer);
     const payload=m.data?.data??m.data;
     const candidates=[payload,payload?.apps,payload?.appDatas,payload?.data,payload?.data?.apps,payload?.data?.appDatas];
     const list=candidates.find(Array.isArray)||[];
     const normalised=list.map(a=>({...a,appId:a.appId||a.app_id||a.id||a.appID,name:a.name||a.title||a.appName||a.appId||a.app_id||a.id,launchType:Number(a.app_type??a.appType)===2?"DEEP_LINK":"NATIVE_LAUNCH"})).filter(a=>a.appId);
     const known=new Set(discoveredApps.map(a=>a.appId));
     normalised.forEach(a=>{if(!known.has(a.appId)){discoveredApps.push(a);known.add(a.appId)}});
     showDiscoveredApps();
     if(discoveredApps.length)$("#appScanStatus").textContent="Found "+discoveredApps.length+" installed apps. Tap one to assign it.";
     else $("#appScanStatus").textContent="The TV replied, but its installed-app list was empty. You can still enter an ID manually.";
    }
    if(m.data?.token){localStorage.setItem(tokenKey,m.data.token);localStorage.setItem("riq-token",m.data.token);}
   }catch{}
  };

  ws.onerror=()=>{
   if(socket!==ws||channelReady)return;
   lastSocketEvent="error";diagnosticError="WebSocket error event; browser does not expose the underlying cause";diagnosticUpdated=new Date().toISOString();
   failed=true;clearTimeout(handshakeTimer);
   // A pre-open WebSocket error is a transport/TLS failure, not proof that
   // Samsung rejected the saved token. Preserve authorisation for fallback.
   setStatus("Secure WebSocket failed. Checking Samsung.lan as an alternate certificate hostname…");
  };
  ws.onclose=e=>{
   if(socket!==ws)return;
   lastSocketEvent="close";socketCloseCode=String(e.code);socketCloseReason=e.reason||"(no reason supplied)";diagnosticUpdated=new Date().toISOString();
   clearTimeout(handshakeTimer);
   if(channelReady){setStatus("Disconnected");scheduleReconnect(ip);return}
   // Only ms.channel.unauthorized proves the saved token is invalid.
   // Do not erase it merely because the socket failed before opening.
   if(!opened&&!channelReady){trySamsungLanFallback(ip).then(used=>{if(!used&&failed)scheduleReconnect(ip)});return;}
   if(failed){scheduleReconnect(ip);return}
   if(opened)setStatus(`WebSocket closed before Samsung connected (code ${e.code||"unknown"}).`);
   else setStatus(`Connection closed before opening (code ${e.code||"unknown"}). Check the TV IP and secure connection.`);
  };
 }catch(e){
  setStatus("Connection could not start. Check the TV IP address and try again.");
 }
}
function key(k){if(!ws||ws.readyState!==1){setStatus("Connect to TV first");return}ws.send(JSON.stringify({method:"ms.remote.control",params:{Cmd:"Click",DataOfCmd:k,Option:"false",TypeOfRemote:"SendRemoteKey"}}))}
// Exit closes stacked TV menus/overlays with Back commands; KEY_EXIT on this TV returns to Home.
async function exitOverlays(){
 if(!ws||ws.readyState!==1){setStatus("Connect to TV first");return}
 setStatus("Closing TV menus and overlays…");
 for(let i=0;i<2;i++){
  if(!ws||ws.readyState!==1){setStatus("Exit stopped: TV disconnected");return}
  key("KEY_RETURN");
  if(i===0)await new Promise(resolve=>setTimeout(resolve,250));
 }
 setStatus("Back commands sent — current app left open",true);
}
const exitOverlaysButton=$("#exitOverlaysButton");
if(exitOverlaysButton)exitOverlaysButton.addEventListener("click",exitOverlays);
async function openBrightness(){
 if(!ws||ws.readyState!==1){setStatus("Connect to TV first");return}
 // Confirmed Samsung Q60C path: Menu > Picture > (down three times) > Expert Settings > Brightness.
 const steps=[
  ["KEY_MENU",650],
  ["KEY_DOWN",300],
  ["KEY_ENTER",500],
  ["KEY_DOWN",250],
  ["KEY_DOWN",250],
  ["KEY_DOWN",250],
  ["KEY_ENTER",550]
 ];
 setStatus("Opening Picture > Expert Settings…");
 if(recordingMacro){
  // Capture the full confirmed brightness navigation path, including its settling delays.
  for(const [command,delay] of steps){
   recordedMacroSteps.push({key:command,duration:150,wait:delay});
  }
  renderRecordedMacroSteps();
  $("#macroRecordStatus").textContent="Recorded Brightness navigation · "+recordedMacroSteps.length+" keys.";
  $("#macroRecordingText").textContent="Recording macro · "+recordedMacroSteps.length+" keys";
 }
 for(const [command,delay] of steps){
  if(!ws||ws.readyState!==1){setStatus("Brightness navigation stopped: TV disconnected");return}
  key(command);
  await new Promise(resolve=>setTimeout(resolve,delay));
 }
 setStatus("Expert Settings opened — Brightness selected",true);
}
// Remote buttons auto-repeat discrete taps while the pointer remains held.
const heldTapPointers=new Map();
const heldTapInterval=200;
function sendRecordedTap(k){
 if(!recordingMacro)return;
 sendHeldKeyCommand("Click",k);
 recordedMacroSteps.push({key:k,duration:100});
 renderRecordedMacroSteps();
 $("#macroRecordStatus").textContent="Recorded "+recordedMacroSteps.length+" key taps.";
 $("#macroRecordingText").textContent="Recording macro · "+recordedMacroSteps.length+" taps";
}
document.querySelectorAll("[data-key]").forEach(btn=>{
 btn.addEventListener("click",e=>{e.preventDefault();e.stopPropagation()});
 btn.addEventListener("pointerdown",e=>{
  e.preventDefault();
  if(heldTapPointers.has(e.pointerId))return;
  const k=btn.dataset.key;
  const tap=()=>{if(recordingMacro)sendRecordedTap(k);else key(k)};
  tap();
  const timer=window.setInterval(tap,heldTapInterval);
  heldTapPointers.set(e.pointerId,{timer,key:k});
  try{btn.setPointerCapture(e.pointerId)}catch{}
 });
});
function stopHeldTap(e){
 const held=heldTapPointers.get(e.pointerId);
 if(!held)return;
 clearInterval(held.timer);
 heldTapPointers.delete(e.pointerId);
}
const quickSettingsButton=$("#quickSettingsButton");
if(quickSettingsButton)quickSettingsButton.addEventListener("click",openBrightness);function render(){const root=$("#apps");root.replaceChildren();shortcuts.forEach((a,i)=>{const b=document.createElement("button");b.className="appbtn";b.innerHTML=`<span class="emoji">${safe(a.icon||"📱")}</span><span>${safe(a.name||"App")}</span>`;b.onclick=()=>launch(i);root.append(b)})}function saveMacros(){localStorage.setItem("riq-macros",JSON.stringify(macros));renderMacros()}
const allowedMacroKeys=new Set(["KEY_POWER","KEY_SETTINGS","KEY_UP","KEY_DOWN","KEY_LEFT","KEY_RIGHT","KEY_ENTER","KEY_RETURN","KEY_HOME","KEY_MENU","KEY_SOURCE","KEY_EXIT","KEY_INFO","KEY_GUIDE","KEY_TOOLS","KEY_VOLUP","KEY_VOLDOWN","KEY_MUTE","KEY_CHUP","KEY_CHDOWN","KEY_PLAY","KEY_PAUSE","KEY_STOP","KEY_REWIND","KEY_FF","KEY_RECORD","KEY_RED","KEY_GREEN","KEY_YELLOW","KEY_BLUE",...Array.from({length:10},(_,i)=>"KEY_"+i)]);
function renderHomeMacros(){const root=$("#homeMacros");if(!root)return;root.replaceChildren();if(!macros.length){const p=document.createElement("p");p.className="note";p.textContent="No macros saved yet. Create one in Settings.";root.append(p);return}macros.forEach((m,i)=>{const b=document.createElement("button");b.type="button";b.className="macro-button";const icon=document.createElement("span");icon.className="macro-icon";icon.textContent=m.icon||"⚡";const label=document.createElement("span");label.textContent=m.name||"Macro";b.append(icon,label);b.addEventListener("click",()=>runMacro(i));root.append(b)})}function renderMacros(){renderHomeMacros();const list=$("#macroList");if(!list)return;list.replaceChildren();if(!macros.length){const p=document.createElement("p");p.className="note";p.textContent="No macros saved yet. Create one using the editor above.";list.append(p);return}macros.forEach((m,i)=>{const row=document.createElement("div");row.className="macro-row";const label=document.createElement("span");label.textContent=m.name+" · "+m.keys.length+" keys";const actions=document.createElement("div");actions.className="macro-actions";const run=document.createElement("button");run.type="button";run.textContent="Run";run.addEventListener("click",()=>runMacro(i));const edit=document.createElement("button");edit.type="button";edit.textContent="Edit";edit.addEventListener("click",()=>{editingMacroIndex=i;$("#macroName").value=m.name;$("#macroIcon").value=m.icon||"⚡";$("#macroKeys").value=(m.steps||m.keys.map(key=>({key,duration:150}))).map(s=>typeof s==="string"?s:(s.key+" ("+s.duration+"ms)")).join(", ");$("#macroDelay").value=String(m.delay||350);$("#saveMacro").textContent="Save changes";openSettings();$("#macroName").focus()});const del=document.createElement("button");del.type="button";del.textContent="Remove";del.addEventListener("click",()=>{macros.splice(i,1);if(editingMacroIndex===i)resetMacroEditor();else if(editingMacroIndex>i)editingMacroIndex--;saveMacros()});actions.append(run,edit,del);row.append(label,actions);list.append(row)})}
function runMacro(index){const m=macros[index];if(!m||macroRunning)return;if(!ws||ws.readyState!==1){setStatus("Connect to TV before running a macro");return}const steps=m.steps||m.keys.map(key=>({key,duration:150}));macroRunning=true;setStatus("Running macro: "+m.name);let step=0;const sendNext=()=>{if(!ws||ws.readyState!==1){macroRunning=false;setStatus("Macro stopped: TV disconnected");return}if(step>=steps.length){macroRunning=false;setStatus("Macro complete: "+m.name,true);return}const item=steps[step++],k=typeof item==="string"?item:item.key,duration=Math.max(100,Math.min(5000,Number(item.duration)||150));try{ws.send(JSON.stringify({method:"ms.remote.control",params:{Cmd:"Press",DataOfCmd:k,Option:"false",TypeOfRemote:"SendRemoteKey"}}));setTimeout(()=>{try{if(ws&&ws.readyState===1)ws.send(JSON.stringify({method:"ms.remote.control",params:{Cmd:"Release",DataOfCmd:k,Option:"false",TypeOfRemote:"SendRemoteKey"}}))}catch{}setTimeout(sendNext,Math.max(0,Math.min(5000,Number(item.wait)||Number(m.delay)||350)))},duration)}catch(e){macroRunning=false;setStatus("Macro stopped: could not send key")}};sendNext()}
let recordingMacro=false;let recordedMacroSteps=[];let recordingKey=null;
function renderRecordedMacroSteps(){const field=$("#macroKeys");if(field)field.value=recordedMacroSteps.map(s=>s.key+" ("+s.duration+"ms"+(s.wait?" wait "+s.wait+"ms":"")+")").join(", ")}
function sendHeldKeyCommand(command,k){if(ws&&ws.readyState===1)ws.send(JSON.stringify({method:"ms.remote.control",params:{Cmd:command,DataOfCmd:k,Option:"false",TypeOfRemote:"SendRemoteKey"}}))}
function finishRecordedKey(e){stopHeldTap(e)}
function stopMacroRecording(openEditor=false){recordingMacro=false;recordingKey=null;const bar=$("#macroRecordingBar"),b=$("#recordMacro"),s=$("#macroRecordStatus");if(bar)bar.hidden=true;if(b)b.textContent="● Record keys";if(s)s.textContent="Recorded "+recordedMacroSteps.length+" key steps. Save the macro when ready.";if(openEditor&&$("#dlg").hidden)openSettings()}
$("#recordMacro")?.addEventListener("click",()=>{if(recordingMacro){stopMacroRecording(true);return}recordedMacroSteps=[];renderRecordedMacroSteps();recordingMacro=true;recordingKey=null;$("#recordMacro").textContent="■ Stop recording";$("#macroRecordStatus").textContent="Recording… press and hold the remote buttons you want in your macro.";$("#macroRecordingBar").hidden=false;closeSettings();$("#macroRecordingText").textContent="Recording macro · 0 keys"});
$("#stopMacroRecording")?.addEventListener("click",()=>stopMacroRecording(true));
document.addEventListener("pointerup",finishRecordedKey,true);
document.addEventListener("pointercancel",finishRecordedKey,true);
// Prevent iOS long-press callouts, text selection and gesture zoom on remote controls.
document.querySelectorAll("button[data-key],#quickSettingsButton,#exitOverlaysButton").forEach(control=>{
 control.addEventListener("contextmenu",e=>e.preventDefault());
 control.addEventListener("gesturestart",e=>e.preventDefault());
});

function resetMacroEditor(){editingMacroIndex=-1;$("#macroName").value="";$("#macroKeys").value="";$("#macroIcon").value="⚡";$("#macroDelay").value="350";$("#saveMacro").textContent="Save macro";stopMacroRecording()}
function createMacro(){const name=$("#macroName").value.trim(),icon=$("#macroIcon").value.trim()||"⚡",raw=$("#macroKeys").value.trim(),delay=Math.max(100,Math.min(3000,Number($("#macroDelay").value)||350));const steps=Array.from(raw.matchAll(/(KEY_[A-Z0-9_]+)(?:\s*\((\d+)\s*ms(?:\s+wait\s+(\d+)\s*ms)?\))?/gi),m=>({key:m[1].toUpperCase(),duration:m[2]?Number(m[2]):150,...(m[3]?{wait:Number(m[3])}:{})}));if(!name){setStatus("Enter a name for the macro");$("#macroName").focus();return}if(!steps.length||steps.length>30||steps.some(s=>!allowedMacroKeys.has(s.key))){setStatus("Record or enter 1–30 valid Samsung keys");return}const keys=steps.map(s=>s.key);const saved={name,icon,keys,steps,delay};if(editingMacroIndex>=0&&macros[editingMacroIndex]){macros[editingMacroIndex]=saved;setStatus("Updated macro: "+name,true)}else{macros.push(saved);setStatus("Saved macro: "+name,true)}recordedMacroSteps=[];resetMacroEditor();saveMacros()}
function launch(i){
 const app=shortcuts[i];
 if(!app.id){setStatus("Add the exact Samsung app ID in Settings");return}
 if(!ws||ws.readyState!==1){setStatus("Connect to TV first");return}
 try{
  const launchType=app.launchType||"DEEP_LINK";
  if(launchType==="DEEP_LINK"&&wsControl&&wsControl.readyState===1&&controlReady){
   wsControl.send(JSON.stringify({id:app.id,method:"ms.application.start",params:{id:app.id}}));
   setStatus("Standard launch request sent: "+app.name);
  }else{
   ws.send(JSON.stringify({method:"ms.channel.emit",params:{event:"ed.apps.launch",to:"host",data:{appId:app.id,action_type:launchType,metaTag:""}}}));
   setStatus((launchType==="DEEP_LINK"?"Remote fallback":"Native launch")+" request sent: "+app.name);
  }
 }catch(e){setStatus("Could not send app launch request: "+(e.message||"connection error"));}
}
function findTVApps(){
 if(!ws||ws.readyState!==1){$("#appScanStatus").textContent="Connect to the TV first. The secure TV connection must be active before scanning.";return}
 clearTimeout(appScanTimer);
 discoveredApps=[];
 showDiscoveredApps();
 $("#appScanStatus").textContent="Requesting installed apps from your Samsung TV (two discovery methods)…";
 appScanTimer=setTimeout(()=>{
  if(!discoveredApps.length)$("#appScanStatus").textContent="The TV did not return an installed-app list. This can happen on some Samsung firmware. You can still enter an app ID manually below.";
 },7000);
 try{
  ws.send(JSON.stringify({method:"ms.channel.emit",params:{event:"ed.installedApp.get",to:"host"}}));
  // Some newer Samsung firmware ignores the basic installed-app query but
  // responds to the Eden app catalogue request.
  ws.send(JSON.stringify({method:"ms.channel.emit",params:{event:"ed.edenApp.get",to:"host"}}));
 }catch(e){
  clearTimeout(appScanTimer);
  $("#appScanStatus").textContent="Could not send the scan request. Check the TV connection.";
 }
}
function showDiscoveredApps(){
 const root=$("#discoveredApps");root.replaceChildren();
 discoveredApps.forEach(app=>{
  const appId=app.appId||app.app_id||app.id;
  const name=app.name||app.title||appId;
  if(!appId)return;
  const b=document.createElement("button");b.type="button";b.className="discovered-app";
  b.textContent=name+" · "+appId;
  b.onclick=()=>{
   const target=Number($("#shortcutTarget").value);
   shortcuts[target].name=name;shortcuts[target].id=appId;shortcuts[target].launchType=app.launchType||"DEEP_LINK";
   localStorage.setItem("riq-apps",JSON.stringify(shortcuts));render();edit();
   $("#appScanStatus").textContent=name+" assigned to shortcut "+(target+1)+".";
  };
  root.append(b);
 });
}function edit(){const root=$("#editor");root.innerHTML="";shortcuts.forEach((a,i)=>{const r=document.createElement("div");r.className="row";r.innerHTML=`<input data-n="${i}" aria-label="Name" value="${safe(a.name)}"><input data-a="${i}" aria-label="App ID" placeholder="TV app ID" value="${safe(a.id)}"><input data-i="${i}" aria-label="Icon" value="${safe(a.icon)}">`;root.append(r)})}$("#manageApps").onclick=()=>{openSettings();edit()};$("#manageMacros").onclick=()=>openSettings();$("#settings").onclick=()=>{openSettings();edit()};$("#close").onclick=()=>closeSettings();$("#connect").onclick=()=>{connect();closeSettings()};$("#disconnect").onclick=()=>{if(ws)ws.close();if(wsControl)wsControl.close();ws=null;wsControl=null;controlReady=false;setStatus("Disconnected")};$("#showConnectionDiagnostics")?.addEventListener("click",showDiagnostics);$("#testTVTLS")?.addEventListener("click",testTVTLS);$("#save").onclick=()=>{shortcuts.forEach((a,i)=>{a.name=$(`[data-n="${i}"]`).value.trim()||"App";a.id=$(`[data-a="${i}"]`).value.trim();a.icon=$(`[data-i="${i}"]`).value.trim()||"📱"});localStorage.setItem("riq-apps",JSON.stringify(shortcuts));render();closeSettings()};
// Send recognised or typed text to the Samsung TV's focused input field.
function sendTextToTV(text){
 if(!ws||ws.readyState!==1)return false;
 const bytes=new TextEncoder().encode(text);
 let binary="";
 for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);
 ws.send(JSON.stringify({method:"ms.remote.control",params:{Cmd:btoa(binary),DataOfCmd:"base64",TypeOfRemote:"SendInputString"}}));
 ws.send(JSON.stringify({method:"ms.remote.control",params:{TypeOfRemote:"SendInputEnd"}}));
 return true;
}
// Voice control uses the browser's built-in speech recognition.
const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
const voiceBtn=$("#voiceBtn"),voiceText=$("#voiceText"),voiceModeBtn=$("#voiceMode");
let recognizer=null,listening=false,voiceMode="commands";
voiceModeBtn.addEventListener("click",()=>{
 voiceMode=voiceMode==="commands"?"dictation":"commands";
 voiceModeBtn.textContent=voiceMode==="commands"?"COMMANDS":"DICTATION";
 voiceFeedback(voiceMode==="commands"?"Command mode: speak remote commands.":"Dictation mode: select a text field on the TV, then speak to type.");
});
function voiceFeedback(message){voiceText.textContent=message}
function runVoiceCommand(raw){
 if(voiceMode==="dictation"){
  if(sendTextToTV(raw))voiceFeedback("Typed on TV: "+raw);
  else voiceFeedback("TV is not connected. Reconnect before dictating.");
  return;
 }
 const spoken=raw.toLowerCase().trim().replace(/[.!?,]/g,"").replace(/\s+/g," ");
 voiceFeedback('Heard: "'+raw+'"');
 const send=k=>key(k);
 const simple={
  "volume up":"KEY_VOLUP","turn volume up":"KEY_VOLUP","louder":"KEY_VOLUP",
  "volume down":"KEY_VOLDOWN","turn volume down":"KEY_VOLDOWN","quieter":"KEY_VOLDOWN",
  "mute":"KEY_MUTE","mute the tv":"KEY_MUTE",
  "power off":"KEY_POWER","turn off":"KEY_POWER","power on":"KEY_POWER","turn on":"KEY_POWER",
  "home":"KEY_HOME","go home":"KEY_HOME","back":"KEY_RETURN","go back":"KEY_RETURN",
  "settings":"KEY_TOOLS","open settings":"KEY_TOOLS","quick settings":"KEY_TOOLS","menu":"KEY_MENU","source":"KEY_SOURCE","input":"KEY_SOURCE",
  "up":"KEY_UP","down":"KEY_DOWN","left":"KEY_LEFT","right":"KEY_RIGHT",
  "select":"KEY_ENTER","okay":"KEY_ENTER","ok":"KEY_ENTER","enter":"KEY_ENTER",
  "play":"KEY_PLAY","pause":"KEY_PLAY","stop":"KEY_STOP",
  "channel up":"KEY_CHUP","next channel":"KEY_CHUP","channel down":"KEY_CHDOWN","previous channel":"KEY_CHDOWN"
 };
 if(simple[spoken]){send(simple[spoken]);return}
 let m=spoken.match(/^(?:go to )?channel (\d{1,3})$/);
 if(m){for(const digit of m[1])send("KEY_"+digit);send("KEY_ENTER");return}
 m=spoken.match(/^(?:open|launch|start) (.+)$/);
 if(m){const wanted=m[1];const index=shortcuts.findIndex(a=>a.name.toLowerCase()===wanted||a.name.toLowerCase().includes(wanted));if(index>=0){launch(index);return}}
 voiceFeedback('Not recognised. Try "volume up", "go home" or "open Netflix".');
}
function toggleVoice(){
 if(!SpeechRecognition){voiceFeedback("Speech recognition is not available in this browser. Try the latest Safari on iPhone.");return}
 if(listening){recognizer.stop();return}
 recognizer=new SpeechRecognition();recognizer.lang="en-ZA";recognizer.continuous=false;recognizer.interimResults=true;recognizer.maxAlternatives=1;
 recognizer.onstart=()=>{listening=true;voiceBtn.classList.add("listening");voiceBtn.textContent="■";voiceFeedback("Listening… speak now")};
 recognizer.onresult=e=>{let interim="";for(let i=e.resultIndex;i<e.results.length;i++){const phrase=e.results[i][0].transcript;if(e.results[i].isFinal)runVoiceCommand(phrase);else interim+=phrase}if(interim)voiceFeedback("Hearing: "+interim)};
 recognizer.onerror=e=>{voiceFeedback(e.error==="not-allowed"?"Microphone permission denied. Allow microphone access in Safari.":"Voice recognition error: "+e.error)};
 recognizer.onend=()=>{listening=false;voiceBtn.classList.remove("listening");voiceBtn.textContent="🎙"};
 try{recognizer.start()}catch(e){voiceFeedback("Could not start the microphone. Please try again.")}
}
voiceBtn.addEventListener("click",toggleVoice);


// On-screen keyboard: Samsung accepts UTF-8 text encoded as base64.
const keyboardDlg=$("#keyboardDlg"),tvText=$("#tvText"),keyboardStatus=$("#keyboardStatus");
$("#keyboardOpen").addEventListener("click",()=>{
 if(!ws||ws.readyState!==1){setStatus("Connect to TV before using the keyboard");return}
 keyboardDlg.showModal();
 keyboardStatus.textContent="Select a text field on the TV, then type here.";
 tvText.focus();
});
$("#keyboardClose").addEventListener("click",()=>keyboardDlg.close());
$("#keyboardSend").addEventListener("click",()=>{
 const text=tvText.value;
 if(!text){keyboardStatus.textContent="Type something first.";tvText.focus();return}
 if(!ws||ws.readyState!==1){keyboardStatus.textContent="TV is not connected. Reconnect first.";return}
 try{
  if(sendTextToTV(text))keyboardStatus.textContent="Text sent to TV.";
  else keyboardStatus.textContent="TV is not connected. Reconnect first.";
 }catch(e){keyboardStatus.textContent="Could not send text. Check the TV connection."}
});

render();renderMacros();
if("serviceWorker"in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
// Reconnect automatically to the most recently confirmed Samsung TV.
const lastGoodIp=localStorage.getItem("riq-last-good-ip")||localStorage.getItem("riq-ip")||"";
if(lastGoodIp){
 $("#tvip").value=lastGoodIp;
 setStatus("Reconnecting to your last TV…");
 window.setTimeout(()=>connect(),250);
}

// User-initiated, same-device token transfer between Safari and the installed PWA.
// The Samsung token is never placed in a URL, sent to our server, or logged.
const copyTVTokenButton=$("#copyTVToken"),pasteTVTokenButton=$("#pasteTVToken"),tokenTransferStatus=$("#tokenTransferStatus");
copyTVTokenButton?.addEventListener("click",async()=>{
 const target=$("#tvip").value.trim();
 const token=localStorage.getItem("riq-token-"+target)||localStorage.getItem("riq-token")||"";
 if(!token){if(tokenTransferStatus)tokenTransferStatus.textContent="No Samsung authorisation token is saved in this browser.";return}
 try{await navigator.clipboard.writeText(token);if(tokenTransferStatus)tokenTransferStatus.textContent="TV authorisation copied. Now open the Home Screen app and tap Import authorisation."}
 catch{if(tokenTransferStatus)tokenTransferStatus.textContent="Clipboard access was blocked. Allow clipboard access and try again."}
});
pasteTVTokenButton?.addEventListener("click",async()=>{
 try{
  const token=(await navigator.clipboard.readText()).trim();
  if(!token||token.length>512||/\s/.test(token)){tokenImportStatus="Clipboard did not contain a valid token";if(tokenTransferStatus)tokenTransferStatus.textContent="Clipboard does not contain a valid Samsung token.";return}
  const target=$("#tvip").value.trim();
  if(!target){tokenImportStatus="TV IP missing";if(tokenTransferStatus)tokenTransferStatus.textContent="Enter the TV IP address first.";return}
  const tvKey="riq-token-"+target;
  localStorage.setItem(tvKey,token);
  localStorage.setItem("riq-token",token);
  const tvSaved=localStorage.getItem(tvKey)===token;
  const globalSaved=localStorage.getItem("riq-token")===token;
  if(!tvSaved||!globalSaved)throw new Error("The imported authorisation could not be verified in app storage.");
  tokenImportStatus="Imported and verified";
  if(tokenTransferStatus)tokenTransferStatus.textContent="Authorisation imported and saved for "+target+". Tap Connect when ready; no automatic connection has been started.";
 }catch(error){tokenImportStatus="Import failed";if(tokenTransferStatus)tokenTransferStatus.textContent=error?.message||"Clipboard access was blocked. Tap Allow if prompted, then try again."}
});

$("#findApps").addEventListener("click",findTVApps);$("#saveMacro").addEventListener("click",createMacro);


// Server-side updater mirrors the proven FilePortal-IQ release installer.
// PHP downloads and verifies the official GitHub package, then replaces the
// hosted application files. The PWA never tries to write to cPanel itself.
const updateBtn=$("#updateBtn");
let updateCsrf="";
let latestUpdate=null;
async function checkForUpdate(){
 if(!updateBtn)return;
 try{
  updateBtn.disabled=false;
  const response=await fetch("./update.php?action=check",{credentials:"same-origin",cache:"no-store"});
  const result=await response.json();
  if(!response.ok||!result.ok)throw new Error(result.message||"Update check failed.");
  updateCsrf=result.csrf||"";
  latestUpdate=result;
  const available=!!result.available;
  updateBtn.classList.toggle("available",available);
  updateBtn.textContent=available?"↻ Update available":(result.current||"Version unknown");
  updateBtn.classList.toggle("version-only",!available);
  updateBtn.setAttribute("aria-label",available?"Download and install "+result.latest:"Remote-IQ version "+(result.current||"unknown")+"; up to date");
 }catch(error){
  updateBtn.classList.remove("available","version-only");
  updateBtn.textContent="↻ Update";
  updateBtn.setAttribute("aria-label","Check for updates");
  console.warn("Remote-IQ update check:",error);
 }
}
async function installLatestUpdate(){
 if(!latestUpdate)await checkForUpdate();
 if(!latestUpdate){setStatus("Could not check for updates. Try again later.");return}
 if(!latestUpdate.available){setStatus("Remote-IQ is already up to date.",true);return}
 const notes=(latestUpdate.notes||"No release notes were provided.").slice(0,2200);
 if(!window.confirm("Remote-IQ "+latestUpdate.latest+" is available.\n\n"+notes+"\n\nDownload and install this update now?"))return;
 updateBtn.disabled=true;
 updateBtn.classList.remove("available");
 updateBtn.textContent="Installing…";
 setStatus("Downloading and verifying the new version…");
 try{
  const body=new URLSearchParams({action:"install",csrf:updateCsrf});
  const response=await fetch("./update.php",{method:"POST",body,credentials:"same-origin",cache:"no-store"});
  const result=await response.json();
  if(!response.ok||!result.ok)throw new Error(result.message||"Update installation failed.");
  updateBtn.textContent="✓ Updated";
  setStatus("Remote-IQ "+result.version+" installed. Reloading…",true);
  // The server has replaced the app files. Ask the browser to check the
  // release-specific service worker, then reload into the new shell.
  try{
   const registration=await navigator.serviceWorker?.getRegistration("./");
   if(registration)await registration.update();
  }catch{}
  window.setTimeout(()=>window.location.reload(),900);
 }catch(error){
  setStatus("Update failed: "+(error.message||"Please try again."));
  updateBtn.textContent="↻ Retry update";
  updateBtn.classList.add("available");
  console.error("Remote-IQ installation:",error);
 }finally{
  updateBtn.disabled=false;
 }
}
updateBtn?.addEventListener("click",installLatestUpdate);
checkForUpdate();


// Touchpad gestures: a tap selects; a directional swipe sends one D-pad key.
// A two-finger vertical swipe sends repeated up/down keys for scrolling.
const trackpad=$("#trackpad"),trackpadStatus=$("#trackpadStatus");

const touchpadModeBtn=$("#touchpadMode"),dpadModeBtn=$("#dpadMode"),touchpadPanel=$("#touchpadPanel"),dpadPanel=$("#dpadPanel");
function setNavigationMode(mode){
 const useTouchpad=mode!=="dpad";
 touchpadPanel.hidden=!useTouchpad;
 dpadPanel.hidden=useTouchpad;
 touchpadModeBtn.classList.toggle("active",useTouchpad);
 dpadModeBtn.classList.toggle("active",!useTouchpad);
 touchpadModeBtn.setAttribute("aria-pressed",String(useTouchpad));
 dpadModeBtn.setAttribute("aria-pressed",String(!useTouchpad));
 if(trackpadStatus)trackpadStatus.textContent=useTouchpad?"Touchpad ready":"Directional pad ready";
}
touchpadModeBtn.addEventListener("click",()=>setNavigationMode("touchpad"));
dpadModeBtn.addEventListener("click",()=>setNavigationMode("dpad"));
setNavigationMode("touchpad");


if(trackpad){
 const activePointers=new Map();
 let gesture=null;
 const threshold=28;
 const sendGesture=(keyName,count=1)=>{
  for(let i=0;i<count;i++)key(keyName);
  if(trackpadStatus)trackpadStatus.textContent=keyName.replace("KEY_","")+" sent";
  trackpad.classList.remove("gesture-flash");
  void trackpad.offsetWidth;
  trackpad.classList.add("gesture-flash");
 };
 trackpad.addEventListener("pointerdown",e=>{
  e.preventDefault();
  trackpad.setPointerCapture?.(e.pointerId);
  activePointers.set(e.pointerId,{x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY});
  if(activePointers.size===1)gesture={startX:e.clientX,startY:e.clientY,moved:false};
 });
 document.addEventListener("pointermove",e=>{
  if(!activePointers.has(e.pointerId))return;
  e.preventDefault();
  const p=activePointers.get(e.pointerId);
  p.lastX=e.clientX;p.lastY=e.clientY;
  if(gesture&&Math.hypot(e.clientX-gesture.startX,e.clientY-gesture.startY)>threshold)gesture.moved=true;
 });
 const finishPointer=(e,cancelled=false)=>{
  if(!activePointers.has(e.pointerId))return;
  e.preventDefault();
  const p=activePointers.get(e.pointerId);
  const endX=cancelled?p.lastX:e.clientX,endY=cancelled?p.lastY:e.clientY;
  const count=activePointers.size;
  activePointers.delete(e.pointerId);
  if(count>=2){
   const dy=endY-p.y;
   if(Math.abs(dy)>threshold)sendGesture(dy<0?"KEY_UP":"KEY_DOWN",2);
   else if(trackpadStatus)trackpadStatus.textContent="Two-finger swipe up or down to scroll";
   gesture=null;return;
  }
  if(!gesture)return;
  const dx=endX-gesture.startX,dy=endY-gesture.startY;
  if(Math.max(Math.abs(dx),Math.abs(dy))<threshold){
   if(!cancelled){key("KEY_ENTER");if(trackpadStatus)trackpadStatus.textContent="Select sent";trackpad.classList.add("gesture-flash")}
  }else{
   const direction=Math.abs(dx)>Math.abs(dy)?(dx<0?"KEY_LEFT":"KEY_RIGHT"):(dy<0?"KEY_UP":"KEY_DOWN");
   sendGesture(direction);
  }
  gesture=null;
 };
 document.addEventListener("pointerup",e=>finishPointer(e,false));
 document.addEventListener("pointercancel",e=>finishPointer(e,true));
 trackpad.addEventListener("contextmenu",e=>e.preventDefault());
 trackpad.addEventListener("keydown",e=>{
  const map={ArrowUp:"KEY_UP",ArrowDown:"KEY_DOWN",ArrowLeft:"KEY_LEFT",ArrowRight:"KEY_RIGHT",Enter:"KEY_ENTER"," ":"KEY_ENTER"};
  if(map[e.key]){e.preventDefault();key(map[e.key])}
 });
}
