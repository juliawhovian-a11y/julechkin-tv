// TV side. PeerJS is loaded only when the viewer asks for a remote.
(() => {
  "use strict";
  document.body.insertAdjacentHTML("beforeend", `
    <style>
    #rcOpen,#rcBox button{cursor:pointer;font:700 15px system-ui;border:1px solid #ffffff50;border-radius:40px;color:white;background:#241244;padding:11px 19px}
    #rcOpen{position:fixed;z-index:48;top:16px;left:16px;transition:opacity .25s;display:flex;gap:8px;align-items:center}
    #rcOpen:before{content:"";width:10px;height:17px;border:2px solid currentColor;border-radius:4px;background:radial-gradient(circle at 50% 83%,currentColor 1px,transparent 2px)}
    #rcOpen.linked{color:#77f8c2}
    body.live #rcOpen{top:60px;opacity:0;pointer-events:none}
    body.live #rcOpen.awake,body.live #rcOpen:focus,body.live #rcOpen:hover{opacity:1;pointer-events:auto}
    #rcPanel[hidden],#rcBox [hidden]{display:none}
    #rcPanel{position:fixed;inset:0;background:#0c0322dc;z-index:100;display:grid;place-items:center;overflow:auto;cursor:auto}
    #rcBox{background:linear-gradient(155deg,#442180,#180d33);border:1px solid #ffffff36;color:white;padding:24px;border-radius:25px;text-align:center;width:min(380px,84vw);box-sizing:border-box;font:16px system-ui;box-shadow:0 15px 70px #0009}
    #rcBox h2{margin:0;font-size:24px}#rcBox p{font-size:15px;line-height:1.4;margin:12px 0}
    #rcQR svg{display:block;width:min(100%,46vh);height:auto;border-radius:15px;margin:auto}
    #rcBox small{display:block;color:#d5c9f4;margin:12px 0 19px}
    #rcBox #rcClose{color:#1b0934;background:#ffcf33}
    </style>
    <button id="rcOpen" type="button" title="Подключить телефон (P)">Пульт</button>
    <div id="rcPanel" hidden><section id="rcBox" role="dialog" aria-modal="true" aria-label="Пульт">
    <h2>Пульт на телефоне</h2><p id="rcStatus" aria-live="polite"></p>
    <div id="rcQR"></div>
    <small>Не показывайте код посторонним. Резервная связь через EMQX с шифрованием команд.</small>
    <button id="rcEnd">Отключить</button> <button id="rcClose">Закрыть</button>
    </section></div>`);
  const panel=$("rcPanel"), open=$("rcOpen"), status=$("rcStatus"), qr=$("rcQR");
  let relay=null,relayTimer,peer=null, link=null, code="", url="", generation=0, pulse, dismiss, hover, lastSeen=0;
  let deadline=0, sleepTimer;
  const live=()=>document.body.classList.contains("live");
  const ad=()=>document.body.classList.contains("ad") && !bumperDone;
  const intro=()=>["adSlate","weatherBreak","adVideoBreak"].some(id=>$(id).classList.contains("on"));
  const player=()=>live() && !bumperDone && !intro() && tvPlayer && tvPlayer.token===playToken ? tvPlayer.p : null;
  const randomID=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
  function notice(t){status.textContent=t}
  function showButton(){
    clearTimeout(hover);
    open.classList.add("awake");
    hover=setTimeout(()=>open.classList.remove("awake"),3200);
  }
  document.addEventListener("pointermove",showButton);
  window.addEventListener("blur",()=>{if(document.activeElement?.tagName==="IFRAME")showButton()});
  // An iframe takes mouse events, so retain a small activation area at the top left.
  open.insertAdjacentHTML("afterend",'<div id="rcEdge" style="position:fixed;top:0;left:0;width:118px;height:15px;z-index:47"></div>');
  $("rcEdge").onpointerenter=showButton;
  $("rcEdge").onclick=showButton;
  function snapshot(){
    const p=player();
    let paused=false,t=0,d=0;
    if(p)try{
      paused=p.getState()==="paused";
      const from=currentItem?.start||0;
      t=Math.max(0,Math.floor(p.getCurrentTime()-from));
      d=Math.max(0,Math.floor((currentItem?.end||p.getDuration())-from));
    }catch(e){}
    if(radioOn)return {type:"state",live:true,ready:true,title:$("songName").textContent,detail:"Новогодняя дискотека",media:!nyFull(),paused:deck.paused,t:Math.floor(deck.currentTime),d:Math.floor(deck.duration)||0,volume:Math.round(tvLevel*100),muted:tvMuted,remaining:Math.max(0,Math.ceil((deadline-Date.now())/60000)),block:blockIdx};
    const title=live()&&nyFull()?(Date.now()<NY_ZERO?"Обратный отсчёт":"С Новым годом!") : !live()?"Эфир выключен":bumperDone?$("bpShow").textContent:intro()?($("weatherBreak").classList.contains("on")?"Котопогода":"Перебивка"):$("nowTitle").textContent;
    return {type:"state",live:live(),title,detail:!live()?"Julechkin-TV":bumperDone?"Далее в эфире":intro()?"Перед рекламой":$("nowSub").textContent,
      ready:!$("go").disabled,paused,media:!!p,skip:ad()||!!bumperDone,volume:Math.round(tvLevel*100),muted:tvMuted,
      remaining:Math.max(0,Math.ceil((deadline-Date.now())/60000)),t,d,
      next:queue[0] ? queue[0].show+" · "+queue[0].num+" сер." : nextBlockInfo()?.show||"",block:blockIdx};
  }
  function send(data){if(link?.open)try{link.send(data)}catch(e){}}
  function stopCurrent(){
    stopRadio();saveLiveCheckpoint();
    try{player()?.pause()}catch(e){}
    ++playToken;
    clearTimeout(errTimer);clearTimeout(scheduleTimer);
    hideAdIntros();hideBumper();hideTapHint();
    bumperDone=null;tvPlayer=null;preparedFirstPlayer=null;currentItem=null;liveProbe=null;
    $("stage").replaceChildren();
    document.body.classList.remove("ad");
    $("guide").classList.remove("show");
    $("bar").classList.remove("show");
    queue=[];
  }
  function sleep(minutes){
    clearTimeout(sleepTimer);
    deadline=minutes?Date.now()+minutes*60000:0;
    if(minutes)sleepTimer=setTimeout(powerOff,minutes*60000);
  }
  function powerOff(){
    sleep(0);stopCurrent();
    document.body.classList.remove("live");
    $("start").style.display="flex";
    try{tvWakeLock?.release()}catch(e){}
    send(snapshot());
  }
  function volume(){
    radioVolume();keepMuted=false;
    const p=player();
    if(p)applyTVSound(p);
    for(const [id,base] of [["bumperMusic",BUMPER_MUSIC.volume],["adCatsAudio",.85]]){
      const a=$(id);
      if(a)try{a.volume=tvMuted?0:base*tvLevel}catch(e){}
    }
  }
  function command(msg){
    const {cmd,value}=msg;
    if(nyFull() && !["off","start","sleep","volume","mute","guide"].includes(cmd))return;
    if(cmd==="guide"){
      send({type:"guide",day:minskWeekdayLabel(),rows:GRID.map((b,i)=>[b.time,guideName(b),hasEpisodes(b)&&!b.music,i]),movie:scheduleDateKey===NY_EVE?["23:59","Обратный отсчёт · С Новым годом!"]:[MOVIES.time,MOVIES.label]});
      return;
    }
    if(cmd==="start" && !live() && !$("go").disabled){$("go").click();return}
    if(cmd==="volume" && Number.isInteger(value) && value>=0 && value<=100){
      tvLevel=value/100;tvMuted=!value;volume();return;
    }
    if(cmd==="mute"){tvMuted=!tvMuted;if(!tvMuted&&!tvLevel)tvLevel=.5;volume();return}
    if(!live())return;
    if(radioOn){
      if(cmd==="pause"){deck.pause();return}
      if(cmd==="play"){deck.play().catch(()=>{});return}
      if(cmd==="next"){nextSong();return}
      if(cmd==="block"||cmd==="select")radioSkip=radioWindow();
    }
    switch(cmd){
      case "off": powerOff();break;
      case "sleep": if([0,15,30,45,60,90].includes(value))sleep(value);break;
      case "pause": player()?.pause();break;
      case "play": if(player())kickPlay(player());break;
      case "info": flashOverlay();break;
      case "next":
        if(bumperDone)skipBumper();
        else if(ad()||!currentItem)playNext();
        else {try{player()?.pause()}catch(e){} ++playToken;clearTimeout(errTimer);onEpisodeEnded()}
        break;
      case "block":
      case "select":{
        const idx=cmd==="block"?GRID.indexOf(nextBlockInfo()):value;
        if(!Number.isInteger(idx)||!GRID[idx]||!hasEpisodes(GRID[idx]))break;
        stopCurrent();startBlock(idx);startNext();break;
      }
    }
  }
  function draw(){
    qr.replaceChildren();
    if(link){notice("Телефон подключён ✓");return}
    if(!url)return;
    notice("Наведите камеру телефона на QR-код и откройте ссылку.");
    const q=qrcode(0,"M");q.addData(url);q.make();
    qr.innerHTML=q.createSvgTag({cellSize:6,margin:24,scalable:true});
  }
  function disconnect(){
    generation++;clearInterval(pulse);clearTimeout(relayTimer);
    const oldRelay=relay;relay=null;
    if(oldRelay && link===oldRelay){
      oldRelay.send({type:"bye"});setTimeout(()=>oldRelay.close(),350);
    }else oldRelay?.close();clearTimeout(dismiss);
    const notify=link && link!==oldRelay && link.open;
    if(notify)send({type:"bye"});
    const prev=peer;peer=null;link=null;code="";url="";
    if(notify)setTimeout(()=>prev?.destroy(),250);else prev?.destroy();
    qr.replaceChildren();open.classList.remove("linked");
  }
  function load(src){
    return new Promise((ok,no)=>{
      const script=document.createElement("script");
      script.src=src;script.onload=ok;script.onerror=no;document.head.append(script);
    });
  }
  async function start(){
    disconnect();
    const version=generation;
    notice("Готовим QR-код…");$("rcEnd").textContent="Отменить";
    const fail=()=>{
      if(generation!==version)return;
      disconnect();notice("Нет связи. Проверьте интернет и попробуйте ещё раз.");$("rcEnd").textContent="Повторить";
    };
    const timeout=setTimeout(()=>{if(!url)fail()},15000);
    try{
      if(!window.qrcode)await load("./vendor/qr.js");
      if(version!==generation)return;
      // Пара «телевизор — пульт» постоянная: тогда ярлык пульта на домашнем экране телефона продолжает работать.
      let pair=null;
      try{pair=JSON.parse(localStorage.getItem("jtv-pair")||"null")}catch(e){}
      if(!pair||![pair.id,pair.code,pair.room,pair.key].every(x=>typeof x==="string"&&/^[0-9a-f]{32}$/.test(x.replace(/^jtv-/,""))))
        pair={id:"jtv-"+randomID(),code:randomID(),room:randomID(),key:randomID()};
      try{localStorage.setItem("jtv-pair",JSON.stringify(pair))}catch(e){}
      code=pair.code;
      const id=pair.id,room=pair.room,key=pair.key;
      clearTimeout(timeout);
      url=new URL("remote.html?v=6",location.href).href+"#"+[id,code,room,key].join(".");
      $("rcEnd").textContent="Отключить";
      draw();
      let connecting=false;
      function accept(c,m,authenticated){
        if(version!==generation||!m||typeof m!=="object")return;
        if(link!==c){
          if(!authenticated)return;
          const old=link;link=c;
          if(old && old!==relay)old.close();
          if(relay && c!==relay){relay.close();relay=null}
          open.classList.add("linked");draw();
          clearTimeout(dismiss);dismiss=setTimeout(()=>panel.hidden=true,1100);
        }
        lastSeen=Date.now();
        if(m.cmd==="unlink"){disconnect();panel.hidden=true;return}
        if(m.cmd)try{command(m)}catch(e){send({type:"error",text:"Команда недоступна для этого видео"})}
        if(m.hello && c===relay)send({...snapshot(),request:m.request});
        else send(snapshot());
      }
      function dropped(c){
        if(version!==generation || !c || link!==c)return;
        link=null;open.classList.remove("linked");draw();backup();
      }
      async function backup(){
        if(version!==generation||link||relay||connecting)return;
        connecting=true;
        try{
          if(!window.jtvRelay)await load("./relay.js?v=2");
          if(version!==generation||link)return;
          const channel=await jtvRelay(room,key,true,(m,c)=>{
            if(c===relay && (!link || link===c))accept(c,m,m?.hello===true);
          },()=>{
            if(version===generation&&!link&&!peer?.open)
              notice("Нет связи с серверами пульта. Проверьте интернет на компьютере.");
          });
          if(version!==generation||link)channel.close();
          else relay=channel;
        }catch(e){if(version===generation&&!link&&!peer?.open)notice("Запасная связь недоступна. Проверьте интернет и обновите браузер.")}
        finally{connecting=false}
      }
      relayTimer=setTimeout(backup,4500);
      pulse=setInterval(()=>{
        if(link && Date.now()-lastSeen>180000){
          const old=link;
          if(old!==relay)old.close();
          dropped(old);
        }
        if(peer?.disconnected && !peer.destroyed)try{peer.reconnect()}catch(e){}
        if(link)send(snapshot());
        else if((relay?.open||peer?.open) && status.textContent.startsWith("Нет связи"))draw();
      },2000);
      try{
        if(!window.Peer)await load("./vendor/peer.min.js");
        if(version!==generation)return;
        let peerTries=0;
        const makePeer=()=>{
        peer=new Peer(id);
        peer.on("connection",c=>{
          if(version!==generation||c.label!=="jtv1"){c.close();return}
          const wait=setTimeout(()=>{if(link!==c)c.close()},8000);
          c.on("data",m=>{
            if(version!==generation)return;
            if(link===relay && relay && Date.now()-lastSeen<3000){c.close();return}
            if(link!==c && (!code||m?.auth!==code)){c.close();return}
            clearTimeout(wait);accept(c,m,m?.auth===code);
          });
          c.on("close",()=>dropped(c));
          c.on("error",()=>c.close());
        });
        peer.on("error",e=>{
          backup();
          // прошлая вкладка ещё числится на сервере: пробуем занять тот же адрес чуть позже
          if(e?.type==="unavailable-id" && peerTries++<6){
            const mine=peer;
            setTimeout(()=>{if(version===generation&&peer===mine&&!mine.open){try{mine.destroy()}catch(x){}makePeer()}},7000);
          }
        });
        };
        makePeer();
      }catch(e){backup()}
    }catch(e){fail()}
  }
  open.onclick=()=>{panel.hidden=false;clearTimeout(dismiss);if(!url)start();else draw();$("rcClose").focus()};
  $("rcClose").onclick=()=>{panel.hidden=true;if(!link)disconnect()};
  $("rcEnd").onclick=()=>{if(!url)start();else{disconnect();panel.hidden=true}};
  panel.onclick=e=>{if(e.target===panel)$("rcClose").click()};
  document.addEventListener("keydown",e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
    if(e.key==="Escape"&&!panel.hidden)$("rcClose").click();
    if(["p","з"].includes(e.key.toLowerCase()))panel.hidden?open.click():$("rcClose").click();
  });
  window.addEventListener("pagehide",()=>{disconnect();panel.hidden=true});
})();
