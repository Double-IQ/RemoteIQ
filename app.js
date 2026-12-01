const $=s=>document.querySelector(s);let ws=null;const status=$(".status"),statusText=$("#status"),led=$("#led");let ip=localStorage.getItem("riq-ip")||"";$("#tvip").value=ip;const defaults=[{name:"Netflix",icon:"🎬",id:"Netflix"},{name:"YouTube",icon:"▶️",id:"YouTube"},{name:"Prime Video",icon:"📺",id:"Amazon"},{name:"Shortcut 4",icon:"＋",id:""}];let shortcuts=JSON.parse(localStorage.getItem("riq-apps")||"null")||defaults;shortcuts.forEach(a=>{if(["Netflix","YouTube","Amazon"].includes(a.id))a.id="";});localStorage.setItem("riq-apps",JSON.stringify(shortcuts));let discoveredApps=[];let appScanTimer=null;function setStatus(t,on=false){statusText.textContent=t;status.classList.toggle("online",on)}function safe(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}function connect(){
 ip=$("#tvip").value.trim();
 if(!ip){setStatus("Enter TV IP address");return}
 localStorage.setItem("riq-ip",ip);
 try{
  if(ws)ws.close();
  const encoded=btoa("RemoteIQ").replace(/=+$/,"");
  // Samsung issues a per-device authorisation token after the first approved connection.
  // Keep it per TV and present it on subsequent WebSocket handshakes.
  const tokenKey="riq-token-"+ip;
  const savedToken=localStorage.getItem(tokenKey)||localStorage.getItem("riq-token")||"";
  let opened=false,channelReady=false,failed=false;
  setStatus(savedToken?"Reconnecting with saved TV authorisation…":"Checking secure connection…");
  const tokenParam=savedToken?"&token="+encodeURIComponent(savedToken):"";
  ws=new WebSocket(`wss://${ip}:8002/api/v2/channels/samsung.remote.control?name=${encoded}${tokenParam}`);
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
   opened=true;
   setStatus("Secure link opened — waiting for Samsung…");
  };
  ws.onmessage=e=>{
   if(socket!==ws)return;
   try{
    const m=JSON.parse(e.data);
    if(m.event==="ms.channel.connect"){
     channelReady=true;clearTimeout(handshakeTimer);
     setStatus("Connected to Samsung TV",true);
    }
    if(m.event==="ms.channel.unauthorized"){
     clearTimeout(handshakeTimer);
     localStorage.removeItem(tokenKey);
     localStorage.removeItem("riq-token");
     setStatus("TV requires authorisation. Approve Remote-IQ once; the TV token will be saved for the next connection.");
    }
    if(m.event==="ed.installedApp.get"||m.event==="ed.edenApp.get"){
     clearTimeout(appScanTimer);
     const payload=m.data?.data??m.data;
     const list=Array.isArray(payload)?payload:(Array.isArray(payload?.apps)?payload.apps:(Array.isArray(payload?.appDatas)?payload.appDatas:[]));
     const normalised=list.map(a=>({...a,appId:a.appId||a.app_id||a.id,name:a.name||a.title||a.appId||a.app_id||a.id})).filter(a=>a.appId);
     const known=new Set(discoveredApps.map(a=>a.appId));
     normalised.forEach(a=>{if(!known.has(a.appId)){discoveredApps.push(a);known.add(a.appId)}});
     showDiscoveredApps();
     if(discoveredApps.length)$("#appScanStatus").textContent="Found "+discoveredApps.length+" installed apps. Tap one to assign it.";
     else $("#appScanStatus").textContent="The TV answered, but did not include an app list.";
    }
    if(m.data?.token){localStorage.setItem(tokenKey,m.data.token);localStorage.setItem("riq-token",m.data.token);}
   }catch{}
  };
  ws.onerror=()=>{
   if(socket!==ws||channelReady)return;
   failed=true;clearTimeout(handshakeTimer);
   setStatus("Secure WebSocket failed. Browser security, TV certificate, IP address or local network may be blocking it.");
  };
  ws.onclose=e=>{
   if(socket!==ws)return;
   clearTimeout(handshakeTimer);
   if(channelReady){setStatus("Disconnected");return}
   if(failed)return;
   if(opened)setStatus(`WebSocket closed before Samsung connected (code ${e.code||"unknown"}).`);
   else setStatus(`Connection closed before opening (code ${e.code||"unknown"}). Check the TV IP and secure connection.`);
  };
 }catch(e){
  setStatus("Connection could not start. Check the TV IP address and try again.");
 }
}
function key(k){if(!ws||ws.readyState!==1){setStatus("Connect to TV first");return}ws.send(JSON.stringify({method:"ms.remote.control",params:{Cmd:"Click",DataOfCmd:k,Option:"false",TypeOfRemote:"SendRemoteKey"}}))}document.querySelectorAll("[data-key]").forEach(b=>b.addEventListener("click",()=>key(b.dataset.key)));function render(){const root=$("#apps");root.replaceChildren();shortcuts.forEach((a,i)=>{const b=document.createElement("button");b.className="appbtn";b.innerHTML=`<span class="emoji">${safe(a.icon||"📱")}</span><span>${safe(a.name||"App")}</span>`;b.onclick=()=>launch(i);root.append(b)})}function launch(i){
 const app=shortcuts[i];
 if(!app.id){setStatus("Find TV Apps in settings, then assign this shortcut");return}
 if(!ws||ws.readyState!==1){setStatus("Connect to TV first");return}
 try{
  ws.send(JSON.stringify({method:"ms.channel.emit",params:{event:"ed.apps.launch",to:"host",data:{appId:app.id,action_type:"DEEP_LINK"}}}));
  setStatus("Launch request sent: "+app.name,true);
 }catch(e){setStatus("Could not send app launch request");}
}
function findTVApps(){
 if(!ws||ws.readyState!==1){$("#appScanStatus").textContent="Connect to the TV first.";return}
 clearTimeout(appScanTimer);
 const catalog=[
  {name:"Netflix",appId:"3201907018807"},
  {name:"YouTube",appId:"111299001912"},
  {name:"Prime Video",appId:"3201910019365"},
  {name:"Disney+",appId:"3201901017640"},
  {name:"Apple TV",appId:"3201807016597"},
  {name:"Spotify",appId:"3201606009684"},
  {name:"Plex",appId:"3201512006963"},
  {name:"Internet",appId:"3201907018784"}
 ];
 discoveredApps=catalog;
 showDiscoveredApps();
 $("#appScanStatus").textContent="Choose an app to assign. These are common Samsung app IDs; availability and IDs can vary by TV region and firmware.";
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
   shortcuts[target].name=name;shortcuts[target].id=appId;
   localStorage.setItem("riq-apps",JSON.stringify(shortcuts));render();edit();
   $("#appScanStatus").textContent=name+" assigned to shortcut "+(target+1)+".";
  };
  root.append(b);
 });
}function edit(){const root=$("#editor");root.innerHTML="";shortcuts.forEach((a,i)=>{const r=document.createElement("div");r.className="row";r.innerHTML=`<input data-n="${i}" aria-label="Name" value="${safe(a.name)}"><input data-a="${i}" aria-label="App ID" placeholder="TV app ID" value="${safe(a.id)}"><input data-i="${i}" aria-label="Icon" value="${safe(a.icon)}">`;root.append(r)})}$("#settings").onclick=()=>{$("#dlg").showModal();edit()};$("#edit").onclick=()=>{$("#dlg").showModal();edit()};$("#close").onclick=()=>$("#dlg").close();$("#connect").onclick=()=>{connect();$("#dlg").close()};$("#disconnect").onclick=()=>{if(ws)ws.close();ws=null;setStatus("Disconnected")};$("#save").onclick=()=>{shortcuts.forEach((a,i)=>{a.name=$(`[data-n="${i}"]`).value.trim()||"App";a.id=$(`[data-a="${i}"]`).value.trim();a.icon=$(`[data-i="${i}"]`).value.trim()||"📱"});localStorage.setItem("riq-apps",JSON.stringify(shortcuts));render();$("#dlg").close()};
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
  "menu":"KEY_MENU","source":"KEY_SOURCE","input":"KEY_SOURCE",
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

render();if("serviceWorker"in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
$("#findApps").addEventListener("click",findTVApps);


// Check GitHub releases and install the published app files into the PWA cache.
const updateBtn=$("#updateBtn");
const RELEASES_URL="https://api.github.com/repos/Double-IQ/RemoteIQ/releases/latest";
const APP_FILES=["index.html","style.css","app.js","manifest.webmanifest"];
const APP_CACHE="remoteiq-shell-v8";
let latestRelease=null;
async function checkForUpdate(){
 if(!updateBtn)return;
 try{
  const response=await fetch(RELEASES_URL,{headers:{"Accept":"application/vnd.github+json"},cache:"no-store"});
  if(!response.ok)throw new Error("Could not check GitHub releases");
  const release=await response.json();
  if(!release||release.draft||release.prerelease||!release.tag_name)throw new Error("No published release");
  latestRelease=release;
  const installed=localStorage.getItem("remoteiq-installed-version")||"";
  const available=installed!==release.tag_name;
  updateBtn.classList.toggle("available",available);
  updateBtn.textContent=available?"↻ Update available":"✓ Up to date";
  updateBtn.setAttribute("aria-label",available?"Download and install "+release.tag_name:"App is up to date");
 }catch(error){
  updateBtn.classList.remove("available");
  updateBtn.textContent="↻ Update";
  updateBtn.setAttribute("aria-label","Check for updates");
 }
}
async function installLatestRelease(){
 if(!latestRelease)await checkForUpdate();
 if(!latestRelease){setStatus("Could not check GitHub for a new version");return}
 updateBtn.disabled=true;
 updateBtn.classList.remove("available");
 updateBtn.textContent="Downloading…";
 try{
  if(!("caches"in window))throw new Error("This browser does not support offline app updates");
  const cacheNames=(await caches.keys()).filter(name=>name.startsWith("remoteiq-shell-"));
  if(!cacheNames.includes(APP_CACHE))cacheNames.push(APP_CACHE);
  const targetCaches=await Promise.all(cacheNames.map(name=>caches.open(name)));
  const base="https://raw.githubusercontent.com/Double-IQ/RemoteIQ/"+encodeURIComponent(latestRelease.tag_name)+"/";
  for(let i=0;i<APP_FILES.length;i++){
   const file=APP_FILES[i];
   updateBtn.textContent="Downloading "+(i+1)+"/"+APP_FILES.length;
   const response=await fetch(base+file,{cache:"no-store"});
   if(!response.ok)throw new Error("Could not download "+file);
   const body=await response.blob();
   if(!body.size)throw new Error("Downloaded file is empty: "+file);
   const localUrl=new URL(file,location.href).href;
   const localRequest=new Request(localUrl);
   const localResponse=new Response(body,{status:200,headers:{
    "Content-Type":file.endsWith(".html")?"text/html":file.endsWith(".css")?"text/css":file.endsWith(".js")?"text/javascript":"application/manifest+json",
    "Cache-Control":"no-cache"
   }});
   // Populate every existing shell cache so even an older active service
   // worker returns the downloaded release rather than a stale cached file.
   await Promise.all(targetCaches.map(targetCache=>targetCache.put(localRequest,localResponse.clone())));
  }
  localStorage.setItem("remoteiq-installed-version",latestRelease.tag_name);
  updateBtn.textContent="Installing…";
  setStatus("Update downloaded. Restarting Remote-IQ…",true);
  setTimeout(()=>location.reload(),350);
 }catch(error){
  console.error(error);
  setStatus("Update failed: "+(error.message||"download error"));
  updateBtn.textContent="Retry update";
  updateBtn.classList.add("available");
 }finally{
  updateBtn.disabled=false;
 }
}
updateBtn?.addEventListener("click",installLatestRelease);
checkForUpdate();
