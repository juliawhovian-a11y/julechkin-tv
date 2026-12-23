// Private, session-only alternative when a direct WebRTC channel cannot be established.
(() => {
  let loading;
  function library(){
    if(window.mqtt)return Promise.resolve();
    if(!loading)loading=new Promise((resolve,reject)=>{
      const s=document.createElement("script");
      s.src="./vendor/mqtt.min.js";s.onload=resolve;
      s.onerror=()=>{loading=null;reject(new Error("MQTT unavailable"))};
      document.head.append(s);
    });
    return loading;
  }
  window.jtvRelay=async function(room,keyHex,host,receive,offline){
    await library();
    const key=await crypto.subtle.importKey("raw",Uint8Array.from(keyHex.match(/../g),h=>parseInt(h,16)),"AES-GCM",false,["encrypt","decrypt"]);
    const root="julechkin/v1/"+room+"/";
    const input=root+(host?"phone":"screen"), output=root+(host?"screen":"phone");
    const encode=s=>new TextEncoder().encode(s);
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
    let outgoing=0,closed=false,subscribed=false;
    const seen=new Map();
    const client=mqtt.connect("wss://broker.emqx.io:8084/mqtt",{
      clientId:"jtv"+id.slice(0,19),clean:true,keepalive:25,connectTimeout:9000,
      reconnectPeriod:3500,resubscribe:false,queueQoSZero:false
    });
    let write=Promise.resolve(),read=Promise.resolve();
    const channel={
      client:id,
      get open(){return !closed && subscribed && client.connected},
      send(data){
        if(!channel.open)return;
        write=write.then(async()=>{
          if(!channel.open)return;
          const iv=crypto.getRandomValues(new Uint8Array(12));
          const body=encode(JSON.stringify({id,n:++outgoing,data}));
          const bytes=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encode(output)},key,body);
          const packet=new Uint8Array(12+bytes.byteLength);
          packet.set(iv);packet.set(new Uint8Array(bytes),12);
          if(channel.open)client.publish(output,packet,{qos:0,retain:false});
        }).catch(()=>{});
      },
      close(){closed=true;client.end(true)}
    };
    client.on("connect",()=>{
      if(closed)return;
      client.subscribe(input,{qos:0},(err,list)=>{
        subscribed=!err && list?.[0]?.qos===0;
        if(!subscribed)offline();
      });
    });
    client.on("close",()=>{subscribed=false;if(!closed)offline()});
    client.on("error",()=>{if(!closed)offline()});
    client.on("message",(topic,buf,packet)=>{
      if(closed||topic!==input||packet.retain||buf.length<28||buf.length>16384)return;
      read=read.then(async()=>{
        const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:buf.subarray(0,12),additionalData:encode(input)},key,buf.subarray(12));
        const m=JSON.parse(new TextDecoder().decode(data));
        if(closed||!Number.isSafeInteger(m.n)||m.n<=(seen.get(m.id)||0))return;
        seen.set(m.id,m.n);receive(m.data,channel);
      }).catch(()=>{});
    });
    return channel;
  };
})();
