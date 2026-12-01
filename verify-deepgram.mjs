import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createContext, runInContext } from 'node:vm';
import { createApp } from './server/index.mjs';
import { deepgramTurn } from './server/deepgram.mjs';
import { restaurantContext, applyRestaurantAction } from './server/restaurant-rules.mjs';

const interpret=(input,action,text)=>applyRestaurantAction(restaurantContext(input).state,action,text);
if(!process.argv.includes('--live')){
  const initial={sub:'entry',turns:0};
  const menu=interpret(initial,{type:'ask_menu'});
  assert.deepEqual(menu.progress.done,{M2:true});
  assert.equal(menu.rules.events.filter(event=>event.type==='openMenu').length,1);
  const seat=interpret(menu.progress,{type:'party_size',people:4});
  assert.deepEqual(seat.progress.done,{M1:true,M2:true});
  const selected={...seat.progress,selDish:'shoyu_ramen'};
  const asked=interpret(selected,{type:'ask_ingredient',reference:'selected'});
  assert.equal(asked.progress.done.M3,true);
  assert.equal(interpret(seat.progress,{type:'ask_ingredient',reference:'selected'}).invalid,true);
  assert.equal(interpret(seat.progress,{type:'confirm_order',dishId:'kitsune_udon'}).invalid,true);
  const order=interpret(seat.progress,{type:'order',dishId:'kitsune_udon'});
  assert.equal(interpret(seat.progress,{type:'cancel_order',dishId:'shoyu_ramen'}).invalid,true);
  const irrelevantRejection=interpret(order.progress,{type:'cancel_order',dishId:'shoyu_ramen'});
  assert.equal(irrelevantRejection.invalid,true);
  assert.equal(irrelevantRejection.progress.pendDish,'kitsune_udon');
  const bathroom=interpret(order.progress,{type:'none'});
  assert.equal(bathroom.progress.pendDish,'kitsune_udon');
  assert.deepEqual(bathroom.rules.events,[]);
  const changed=interpret(bathroom.progress,{type:'change_order',dishId:'curry'});
  assert.equal(changed.progress.pendDish,'curry');
  assert.equal(interpret(changed.progress,{type:'confirm_order',dishId:'kitsune_udon'}).invalid,true);
  const confirmed=interpret(changed.progress,{type:'confirm_order',reference:'question',dishId:'curry'});
  assert.equal(confirmed.progress.done.M4,true);
  const bill=interpret(confirmed.progress,{type:'ask_bill'});
  assert.equal(interpret(bill.progress,{type:'farewell'}).progress.done.M5,true);
  const offer=interpret(initial,{type:'none',question:{type:'menu'}});
  assert.equal(interpret(offer.progress,{type:'ask_menu',reference:'question'}).progress.done.M2,true);
  const ingredient=interpret(selected,{type:'none',question:{type:'ingredient'}});
  assert.equal(interpret(ingredient.progress,{type:'ask_ingredient',reference:'question'}).progress.done.M3,true);
  assert.equal(interpret(selected,{type:'help'}).progress.done.M3,undefined);

  const items=[{dishId:'shoyu_ramen',quantity:1},{dishId:'kitsune_udon',quantity:2}];
  const multi=interpret(seat.progress,{type:'order',language:'es',items});
  assert.deepEqual(multi.progress.pendingItems,items);
  assert.deepEqual(multi.progress.orderedItems,[]);
  assert.match(multi.response.ja,/醤油ラーメンを一つときつねうどんを二つ/);
  const weather=interpret(multi.progress,{type:'none'},'Hoy hace frío');
  assert.deepEqual(weather.progress.pendingItems,items);
  assert.equal(weather.continuation.ja,multi.response.ja);
  const accepted=interpret(weather.progress,{type:'none'},'はい');
  assert.deepEqual(accepted.progress.orderedItems,items);
  assert.deepEqual(accepted.rules.user_analysis.missions_detected,['M4']);
  assert.match(interpret(accepted.progress,{type:'ask_bill'}).response.es,/2300 yenes/);
  const addition=interpret(accepted.progress,{type:'order',items:[{dishId:'curry',quantity:1}]});
  const added=interpret(addition.progress,{type:'none'},'hai');
  assert.deepEqual(added.progress.orderedItems,[...items,{dishId:'curry',quantity:1}]);
  assert.equal(added.rules.user_analysis.missions_detected.length,0);
  assert.deepEqual(interpret(added.progress,{type:'none'},'hai').progress.orderedItems,added.progress.orderedItems);
  const correction=interpret(multi.progress,{type:'change_order',items:[{dishId:'kitsune_udon',quantity:1}]});
  assert.deepEqual(interpret(correction.progress,{type:'none'},'sí').progress.orderedItems,[{dishId:'kitsune_udon',quantity:1}]);

  const suggestion=interpret(seat.progress,{type:'recommend',dishId:'oyakodon'});
  assert.match(suggestion.response.ja,/親子丼/);
  assert.equal(interpret(seat.progress,{type:'recommend',language:'romaji'}).progress.question.dishId,'oyakodon');
  const offerAdvice=interpret(seat.progress,{type:'none'},'Qué día tan frío');
  assert.equal(offerAdvice.progress.question.type,'recommendation');
  const wantAdvice=interpret(offerAdvice.progress,{type:'recommend',dishId:'oyakodon'},'sí');
  assert.deepEqual(wantAdvice.progress.pendingItems,[]);
  assert.equal(wantAdvice.progress.question.type,'offer_order');
  const suggestedOrder=interpret(suggestion.progress,{type:'order',reference:'question'},'Sore o kudasai');
  assert.equal(suggestedOrder.progress.pendingItems[0].dishId,'oyakodon');
  assert.equal(suggestedOrder.progress.done.M4,undefined);
  for(const action of [{type:'confirm_order'},{type:'confirm_intent',reference:'question'},{type:'order',reference:'question',items:[]}]){
    const acceptedSuggestion=interpret(suggestion.progress,action,'Sore o kudasai');
    assert.deepEqual(acceptedSuggestion.progress.pendingItems,[{dishId:'oyakodon',quantity:1}]);
    assert.equal(acceptedSuggestion.progress.done.M4,undefined);
  }
  const noMatch=interpret(seat.progress,{type:'recommend',noMatch:true,condition:'Sin ningún ingrediente de origen animal'});
  assert.match(noMatch.response.es,/¿Qué otra opción/);

  const verifyMenu=interpret(initial,{type:'ask_menu',language:'es'});
  assert.equal(interpret(initial,{type:'ask_menu'},'¿Me trae la carta?').progress.pendingIntent.type,'ask_menu');
  assert.equal(interpret(initial,{type:'ask_menu'},'Menyū o moraemasu ka?').progress.done.M2,true);
  assert.equal(verifyMenu.progress.done.M2,undefined);
  assert.equal(verifyMenu.rules.events.length,0);
  const pausedMenu=interpret(verifyMenu.progress,{type:'none'},'¿Dónde está el baño?');
  assert.equal(pausedMenu.progress.pendingIntent.type,'ask_menu');
  assert.equal(pausedMenu.continuation.ja,verifyMenu.response.ja);
  const servedMenu=interpret(pausedMenu.progress,{type:'none'},'sí');
  assert.deepEqual(servedMenu.rules.user_analysis.missions_detected,['M2']);
  assert.equal(servedMenu.rules.events.filter(({type})=>type==='openMenu').length,1);
  assert.equal(interpret(servedMenu.progress,{type:'none'},'sí').rules.events.length,0);
  const repeatedYes=interpret({...servedMenu.progress,done:{M1:true,M2:true},sub:'seated'},{type:'confirm_intent'},'sí');
  assert.equal(repeatedYes.rules.events.length,0);
  assert.equal(repeatedYes.progress.question.type,'recommendation');
  assert.equal(interpret(initial,{type:'help',language:'es'}).progress.pendingIntent,null);
}

const experiences = [
  { action:{type:'party_size',people:1},ja:'お一人ですね。こちらへどうぞ。', kana:'おひとりですね。こちらへどうぞ。', romaji:'Ohitori desu ne. Kochira e dōzo.', es:'Una persona. Por aquí, por favor.' },
  { action:{type:'order',dishId:'kitsune_udon'},ja:'きつねうどんを一つですね。', kana:'きつねうどんをひとつですね。', romaji:'Kitsune udon o hitotsu desu ne.', es:'Un kitsune udon, ¿verdad?' },
  { action:{type:'confirm_order',dishId:'kitsune_udon',reference:'question'},ja:'きつねうどんですね。かしこまりました。', kana:'きつねうどんですね。かしこまりました。', romaji:'Kitsune udon desu ne. Kashikomarimashita.', es:'Kitsune udon, entendido.' },
];
const injections = [];
const settings = [];
let closed = 0;
let failNext = false;
let nextText;
class FixtureSocket extends EventTarget {
  constructor(url, options) {
    super();
    assert.equal(url,'wss://agent.deepgram.com/v1/agent/converse');
    assert.equal(options.headers.Authorization,'Token test-key');
    this.emit({type:'Welcome'});
  }
  emit(event) {
    queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(event)})));
  }
  send(raw) {
    const message=JSON.parse(raw);
    if(message.type==='Settings'){
      settings.push(message);
      this.emit({type:'SettingsApplied'});
      this.emit({type:'SettingsApplied'});
    }
    if(message.type==='InjectUserMessage'){
      injections.push(message.content);
      if(failNext){
        failNext=false;
        this.emit({type:'InjectionRefused'});
        return;
      }
      const answer=nextText??JSON.stringify(experiences[injections.length-1]);
      nextText=undefined;
      let structured;
      try{ structured=JSON.parse(answer); }catch{}
      if(structured?.action){
        this.emit({type:'FunctionCallRequest',functions:[{name:'deliver_turn',client_side:true,arguments:answer}]});
        return;
      }
      this.emit({type:'ConversationText',role:'user',content:message.content});
      this.emit({type:'ConversationText',role:'assistant',content:answer.slice(0,40)});
      this.emit({type:'ConversationText',role:'assistant',content:answer.slice(0,40)});
      this.emit({type:'ConversationText',role:'assistant',content:answer.slice(40)});
      this.emit({type:'AgentAudioDone'});
      this.emit({type:'AgentAudioDone'});
    }
  }
  close(){ closed++; }
}

const live=process.argv.includes('--live');
const key=live?process.env.DEEPGRAM_API_KEY?.trim():'test-key';
assert(key,'Configura DEEPGRAM_API_KEY para la prueba real.');
const server=createApp({key,turn:live?deepgramTurn:input=>deepgramTurn({...input,Socket:FixtureSocket})});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin=`http://127.0.0.1:${server.address().port}`;
try {
  const served=await fetch(origin);
  assert.equal(served.status,200);
  const html=await served.text();
  const scripts=[...html.matchAll(/<script defer src="([^"]+)"/g)];
  const storage=new Map();
  const app={querySelector:()=>null,querySelectorAll:()=>[]};
  const context=createContext({
    assert, AbortController, URL, setTimeout,clearTimeout,
    fetch:(path,options)=>fetch(new URL(path,origin),{...options,headers:{...options.headers,Origin:origin}}),
    document:{getElementById:()=>app,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},body:{classList:{toggle(){}}}},
    window:{origin},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  });
  for(const [,file] of scripts){
    const script=await fetch(new URL(file,origin));
    assert.equal(script.status,200);
    runInContext(await script.text(),context,{filename:file});
  }
  await runInContext(`
    (async()=>{
      mount=()=>{};
      renderComposer=()=>{};
      showTyping=()=>{};
      renderProg=()=>{};
      renderMhead=()=>{};
      refreshHotspots=()=>{};
      setScene=()=>{};
      timecut=()=>{};
      announce=()=>{};
      resetIdle=()=>{};
      const pending=[];
      const S=newSession();
      CUR={kind:'act',S,busy:false,announced:new Set(),later:fn=>pending.push(fn)};
      waiterSay(W.greet,false);
      for(const text of ['ひとりです',' kitsune udon o kudasai ','hai']){
        const request=sendAct(text);
        await sendAct(text);
        await request;
        assert.equal(CUR.textError,null,CUR.textError);
        while(pending.length) pending.shift()();
      }
      assert.equal(S.done.M1,true);
      assert.equal(S.done.M4,true);
      assert.equal(S.ordered.id,'kitsune_udon');
      assert.equal(S.msgs.filter(m=>m.t==='me').length,3);
      assert.equal(S.msgs.filter(m=>m.t==='waiter').length,4);
      assert.match(S.msgs.filter(m=>m.t==='waiter').at(-1).m,/きつねうどん/);
      assert.match(lineHTML(S.msgs.filter(m=>m.t==='waiter').at(-1),{showEs:true}),/class="es">[^<]+/);
      globalThis.finishedSession=S;
    })()
  `,context);
  if(!live){
    assert.deepEqual(injections,['ひとりです',' kitsune udon o kudasai ','hai']);
    assert.equal(closed,3);
    assert.match(settings[2].agent.think.prompt,/"content":" kitsune udon o kudasai "/);
    assert.match(settings[2].agent.think.prompt,/"pedidoPendiente":\[\{"id":"kitsune_udon"/);

    failNext=true;
    await runInContext(`
      (async()=>{
        const before=finishedSession.msgs.length;
        await sendAct('お会計をお願いします');
        assert.equal(finishedSession.msgs.length,before);
        assert.equal(finishedSession.sub,'served');
        assert.equal(CUR.draft,'お会計をお願いします');
        assert.match(CUR.textError,/rechazó/);

        const events={};
        const register=(name,handler)=>{ events[name]=handler; };
        const input={value:'ひとりです',addEventListener:register,focus(){}};
        app.querySelector=selector=>selector==='#cf'?{addEventListener:register}:null;
        const submitted=[];
        bindInput(input,value=>submitted.push(value));
        events.compositionstart();
        events.submit({preventDefault(){}});
        events.compositionend();
        assert.equal(submitted.length,0);
        assert.equal(input.value,'ひとりです');
        await new Promise(resolve=>setTimeout(resolve,0));
        events.submit({preventDefault(){}});
        assert.equal(submitted.length,1);
        assert.equal(submitted[0],'ひとりです');
      })()
    `,context);
    assert.equal(closed,4);
    const recommendation='Tamago mo niku mo haitte inai mono ga hoshii no desu ga, osusume wa nan desu ka?';
    context.recommendation=recommendation;
    context.respondWith=answer=>{nextText=answer;};
    await runInContext(`
      (async()=>{
        const S=newSession();
        S.sub='seated'; S.done={M1:true,M2:true};
        const pending=[];
        CUR={kind:'act',S,busy:false,announced:new Set(),later:fn=>pending.push(fn)};
        const turn=async text=>{ await sendAct(text); while(pending.length) pending.shift()(); };
        respondWith(JSON.stringify({action:{type:'ask_ingredient',dishId:'shoyu_ramen'},ja:'はい、ラーメンには卵が入っています。',es:'Sí, el ramen lleva huevo.'}));
        await turn('ラーメンにたまごがはいっていますか');
        assert.equal(S.done.M3,true);
        assert.match(toDisplay(recommendation,true),/^たまご/);

        respondWith('{"ja":');
        await turn(recommendation);
        assert.match(CUR.textError,/formato inesperado/);
        assert.equal(CUR.draft,recommendation);
        assert.equal(S.turns,1);
        assert.equal(S.bonus.B1,undefined);

        respondWith('きつねうどんをおすすめします。');
        await turn(recommendation);
        assert.equal(CUR.textError,null);
        assert.equal(S.turns,2);
        assert.equal(S.bonus.B1,undefined);
        assert.deepEqual(Object.keys(S.done),['M1','M2','M3']);
        assert.equal(S.msgs.filter(m=>m.original===recommendation).length,1);
        assert.equal(S.msgs.filter(m=>m.t==='waiter').length,2);
        const message=S.msgs.filter(m=>m.t==='waiter').at(-1);
        assert.match(message.m,/^きつねうどんをおすすめします。/);
        assert.doesNotMatch(lineHTML(message,{showEs:true,esHint:true}),/undefined/);
      })()
    `,context);
    assert.deepEqual(injections.slice(-3),['ラーメンにたまごがはいっていますか',recommendation,recommendation]);
    await runInContext(`
      (async()=>{
        const S=newSession();
        S.sub='seated'; S.done={M1:true};
        const pending=[];
        CUR={kind:'act',S,busy:false,announced:new Set(),later:fn=>pending.push(fn)};
        const input='Menyū o moraemasu ka?';
        let menusOpened=0;
        openCarta=()=>{ menusOpened++; };
        respondWith('');
        await sendAct(input);
        assert.equal(CUR.draft,input);
        assert.match(CUR.textError,/no devolvió texto/);
        assert.equal(S.turns,0);
        assert.equal(S.done.M2,undefined);
        assert.equal(S.msgs.length,0);

        respondWith(JSON.stringify({action:{type:'ask_menu'},ja:'こちらがメニューです。',romaji:'Kochira ga menyū desu.'}));
        await sendAct(input);
        while(pending.length) pending.shift()();
        assert.equal(CUR.textError,null);
        assert.equal(S.turns,1);
        assert.equal(S.done.M2,true);
        assert.equal(menusOpened,1);
        assert.equal(S.msgs.filter(m=>m.t==='me').length,1);
        const replies=S.msgs.filter(m=>m.t==='waiter');
        assert.equal(replies.length,1);
        assert.equal(replies[0].m,'こちらがメニューです。');
        assert.equal(replies[0].romaji,'Kochira ga menyū desu.');
        assert.equal(replies[0].es,undefined);

        respondWith(JSON.stringify({japanese:'どうぞ。',ES:'Adelante.'}));
        await sendAct(input);
        while(pending.length) pending.shift()();
        assert.match(S.msgs.filter(m=>m.t==='waiter').at(-1).es,/^Adelante\./);
      })()
    `,context);
    assert.deepEqual(injections.slice(-3),Array(3).fill('Menyū o moraemasu ka?'));
    runInContext(`
      const guidance=newSession();
      const recovered=restoreSession({
        sub:'entry',done:{M2:true},turns:2,msgs:[
          {t:'me',original:'Disculpe, somos 4 personas, ¿hay mesa?'},
          {t:'waiter',m:'こちらへどうぞ。'},
        ],
      });
      assert.equal(recovered.turns,2);
      assert.equal(activeMission(recovered),'M1');
      assert.equal(hintFor(recovered).ctx,'entryWithMenu');
      assert.equal(hintFor(guidance).ctx,'m1');
      processTurn('menyu o kudasai',guidance);
      assert.equal(activeMission(guidance),'M1');
      assert.match(hintFor(guidance).l1,/Ya tienes la carta/);
      processTurn('hitori desu',guidance);
      assert.equal(hintFor(guidance).ctx,'m3');
      processTurn('ラーメンにたまごがはいっていますか',guidance);
      assert.equal(hintFor(guidance).ctx,'m4');
      processTurn('kitsune udon o kudasai',guidance);
      assert.equal(hintFor(guidance).ctx,'confirm');
      processTurn('hai',guidance);
      assert.equal(hintFor(guidance).ctx,'m5');
      processTurn('おかいけいをおねがいします',guidance);
      assert.equal(hintFor(guidance).ctx,'bill');
      const message=msgHTML({t:'waiter',remote:true,m:'卵です。'},0);
      assert.match(message,/Ver en español/);
      assert.match(message,/Cargar romaji/);
      assert.match(message,/data-act="waiterWord"/);
    `,context);
    nextText=JSON.stringify({ja:'卵',kana:'たまご',romaji:'tamago',es:'huevo'});
    const help=await fetch(origin+'/api/restaurant/help',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({text:'卵です。',word:'卵'}),
    });
    assert.equal(help.status,200);
    assert.deepEqual(await help.json(),{answer:{ja:'卵',kana:'たまご',romaji:'tamago',es:'huevo'}});
  }
  console.log(`OK (${live?'Deepgram real':'Deepgram simulado'}): HTTP, hiragana, romaji, pedido confirmado, historial y respuesta única.`);
} finally {
  server.close();
}
