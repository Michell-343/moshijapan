import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const data=['restaurant-data','japanese'].map(file=>readFileSync(new URL(`../src/${file}.js`,import.meta.url),'utf8')).join('\n');
const {menu,missions,bonuses,plain,kanaOf,romajiOf}=runInNewContext(data+'\n({menu:MENU,missions:MISSIONS,bonuses:BONUS,plain,kanaOf,romajiOf})');
const dish=id=>menu.find(item=>item.id===id);
const phases=['entry','seated','confirm','served','bill'];
const questionTypes=['party','menu','ingredient','confirm','dish','recommendation','offer_order','verify'];
const verifiable=['party_size','ask_menu','ask_ingredient','ingredient_restriction','ask_bill'];
// A provider can omit the language field. These signals infer language only.
const unmistakablySpanish=text=>/[¿¡ñáéíóúü]/i.test(text)||
  /\b(?:el|la|los|las|por favor|con|quiero|quisiera|puede|puedo|gracias|somos)\b/i.test(text);

function question(value){
  if(!questionTypes.includes(value?.type)) return null;
  return {type:value.type,dishId:dish(value.dishId)?.id??null};
}
function basket(items){
  if(!Array.isArray(items)||items.length>20) return null;
  const quantities=new Map();
  for(const item of items){
    const {dishId,quantity}=item||{};
    if(!dish(dishId)||!Number.isSafeInteger(quantity)||quantity<1||quantity>20) return null;
    const total=(quantities.get(dishId)||0)+quantity;
    if(total>20) return null;
    quantities.set(dishId,total);
  }
  return [...quantities].map(([dishId,quantity])=>({dishId,quantity}));
}
function savedBasket(items,id,quantity){
  return Array.isArray(items)&&items.length?basket(items):dish(id)?basket([{dishId:id,quantity:quantity||1}]):[];
}
const totalYen=items=>items.reduce((sum,item)=>sum+dish(item.dishId).price*item.quantity,0);
const describe=({dishId,quantity})=>({id:dishId,nombre:plain(dish(dishId).m),yenes:dish(dishId).price,cantidad:quantity});

function normalizeIntent(value){
  if(!verifiable.includes(value?.type)) return null;
  return {
    type:value.type,people:Number.isSafeInteger(value.people)?value.people:null,
    dishId:dish(value.dishId)?.id??null,
    reference:['selected','question'].includes(value.reference)?value.reference:null,
    condition:typeof value.condition==='string'?value.condition.trim().slice(0,160):null,
  };
}

export function restaurantContext(input){
  if(!phases.includes(input?.sub)||!Number.isSafeInteger(input.turns)||input.turns<0||input.turns>=10000) return null;
  const flags=(keys,values)=>Object.fromEntries(keys.filter(({id})=>values?.[id]===true).map(({id})=>[id,true]));
  const pendingItems=savedBasket(input.pendingItems,input.pendDish,input.pendQty);
  const orderedItems=savedBasket(input.orderedItems,input.ordered,input.orderedQty);
  if(!pendingItems||!orderedItems) return null;
  const state={
    sub:input.sub,turns:input.turns,done:flags(missions,input.done),bonus:flags(bonuses,input.bonus),
    selDish:dish(input.selDish)?.id??null,pendingItems,orderedItems,
    pendingIntent:normalizeIntent(input.pendingIntent),
    question:question(input.question),greeted:input.greeted===true,slow:input.slow===true,
    pendingQuestion:null,awaitWhich:null,fail:0,ended:false,expr:[],
  };
  if((state.sub==='entry'&&state.done.M1)||(state.sub==='seated'&&!state.done.M1)||
     (state.sub==='confirm')!==!!pendingItems.length||
     (['served','bill'].includes(state.sub)&&!state.done.M4)||
     (!!orderedItems.length!==!!state.done.M4)||state.done.M5) return null;
  if(state.sub==='confirm'&&!state.question) state.question={type:'confirm',dishId:null};
  if(!state.question&&state.sub==='entry') state.question={type:'party',dishId:null};
  return {state,context:{
    etapa:state.sub,misiones:Object.keys(state.done),preguntaPendiente:state.question,accionPorVerificar:state.pendingIntent,
    mirando:state.selDish?describe({dishId:state.selDish}):null,
    pedidoPendiente:pendingItems.map(describe),pedidoConfirmado:orderedItems.map(describe),totalYenes:totalYen(orderedItems),
  }};
}

const line=(m,es)=>({ja:plain(m),kana:kanaOf(m),romaji:romajiOf(m),es});
const unit=['','一{ひと}つ','二{ふた}つ','三{みっ}つ','四{よっ}つ','五{いつ}つ','六{むっ}つ','七{なな}つ','八{やっ}つ','九{ここの}つ'];
function orderLine(items,confirmed=false){
  const jp=items.map(({dishId,quantity})=>`${dish(dishId).m}|を|${unit[quantity]||quantity+'個{こ}'}`).join('|と|');
  const es=items.map(({dishId,quantity})=>`${quantity} × ${dish(dishId).es}`).join(' y ');
  return line(jp+(confirmed?'|ですね。|かしこまりました。':'|ですね？'),
    confirmed?`Pedido confirmado: ${es}.`:`¿Confirmas ${es}?`);
}
function verification(intent){
  switch(intent.type){
    case 'ask_menu': return line('メニュー|ですね？','¿Quiere ver la carta?');
    case 'party_size': return line(`${intent.people}名様{めいさま}|ですね？`,`¿Son ${intent.people} personas?`);
    case 'ask_bill': return line('お会計{かいけい}|ですね？','¿Quiere la cuenta?');
    case 'ask_ingredient': return line(`${dish(intent.dishId).m}|の|材料{ざいりょう}|ですね？`,'¿Quiere saber qué lleva este plato?');
    default: return line('材料{ざいりょう}|について|の|ご質問{しつもん}|ですね？','¿Su consulta es sobre los ingredientes?');
  }
}

export function applyRestaurantAction(current, interpretation, text=''){
  const S={...current,done:{...current.done},bonus:{...current.bonus},turns:current.turns+1,expr:[]};
  let request=interpretation||{type:'none'};
  const brief=text.normalize('NFKC').trim().toLowerCase().replace(/[。.!！?？]+$/u,'');
  const affirmative=/^(?:s[ií]|hai|はい|ええ|claro|de acuerdo)$/u.test(brief);
  let verified=false;
  if(affirmative){
    if(S.question?.type==='verify'&&S.pendingIntent){
      request=S.pendingIntent; verified=true;
    }else if(S.question?.type==='confirm'){
      request={type:'confirm_order',reference:'question'};
    }else if(S.question?.type==='menu'){
      request={type:'ask_menu',reference:'question'};
    }else if(S.question?.type==='offer_order'&&S.question.dishId){
      request={type:'order',reference:'question'};
    }else if(S.question?.type==='recommendation'){
      request={...request,type:'recommend'};
    }
  }
  if(request.type==='confirm_intent'&&S.question?.type==='verify'&&S.pendingIntent){
    request=S.pendingIntent; verified=true;
  }
  if(['confirm_order','confirm_intent'].includes(request.type)&&S.question?.type==='offer_order'){
    request={...request,type:'order',reference:'question'};
  }
  const action=request.type||'none', events=[], completed=[];
  let invalid=false, response, continuation;
  const done=id=>{
    if(S.done[id]) return;
    S.done[id]=true; completed.push(id); events.push({type:'mission',id});
  };
  const target=dish(request.dishId)||(request.reference==='selected'?dish(S.selDish):
    request.reference==='question'?dish(S.question?.dishId):null);
  const contextReply=request.reference==='question';
  const finish=()=>{done('M5');S.ended=true;events.push({type:'end',delay:0});};

  const intent=normalizeIntent({...request,dishId:target?.id});
  const mayVerify=!verified&&(request.language==='es'||unmistakablySpanish(text))&&intent&&
    (action!=='party_size'||(intent.people>=1&&intent.people<=99))&&
    (action!=='ask_ingredient'||target)&&
    (action!=='ingredient_restriction'||intent.condition)&&
    (action!=='ask_bill'||S.orderedItems.length&&!S.pendingItems.length);
  if(mayVerify){
    S.pendingIntent=intent; S.question={type:'verify',dishId:intent.dishId};
    // Ingredient details remain in the conversation history for the confirming turn.
    response=verification(intent);
  }else switch(action){
    case 'party_size':
      if(!Number.isInteger(request.people)||request.people<1||request.people>99){invalid=true;break;}
      done('M1');
      if(S.sub==='entry'){S.sub='seated';events.push({type:'scene',scene:'mesa',delay:0});}
      if(S.question?.type==='party') S.question=null;
      if(verified) response=line('こちらへ|どうぞ。','Por aquí, por favor.');
      break;
    case 'ask_menu':
      if(contextReply&&!verified&&S.question?.type!=='menu'){invalid=true;break;}
      done('M2');events.push({type:'openMenu',delay:0});
      if(S.question?.type==='menu') S.question=null;
      if(verified) response=line('こちら|が|メニュー|です。','Aquí tiene la carta.');
      break;
    case 'ask_ingredient':
      if(!target||(contextReply&&!verified&&!['ingredient','dish'].includes(S.question?.type))){
        invalid=true;S.question={type:'dish',dishId:null};break;
      }
      done('M3');S.selDish=target.id;
      if(['ingredient','dish'].includes(S.question?.type)) S.question=null;
      break;
    case 'ingredient_restriction':
      if(!intent?.condition){invalid=true;break;}
      done('M3');break;
    case 'recommend':{
      const condition=typeof request.condition==='string'&&request.condition.trim();
      const suggested=request.noMatch?null:target?.food?target:!condition?dish('oyakodon'):null;
      if(condition) done('M3');
      if(suggested){
        S.question={type:'offer_order',dishId:suggested.id};
        response=line(`${suggested.m}|が|おすすめ|です。|${suggested.main}|が|入{はい}って|います。|いかが|ですか。`,
          `Recomiendo ${suggested.es}. Lleva ${suggested.mainEs}. ¿Quiere pedirlo?`);
      }else{
        S.question={type:'recommendation',dishId:null};
        response=line('条件{じょうけん}|に|合{あ}う|料理{りょうり}|は|確認{かくにん}|できません。|ほか|の|料理{りょうり}|は|いかがですか。',
          'Con la carta no puedo confirmar un plato que cumpla esa condición. ¿Qué otra opción le interesaría?');
      }
      break;
    }
    case 'order':
    case 'change_order':{
      const products=Array.isArray(request.items)&&!request.items.length?null:request.items;
      const requested=basket(products??(target?[{dishId:target.id,quantity:request.quantity??1}]:null));
      if(!requested?.length||(action==='change_order'&&!S.pendingItems.length)){invalid=true;break;}
      const next=action==='order'&&request.addToPending===true?basket([...S.pendingItems,...requested]):requested;
      if(!next){invalid=true;break;}
      S.pendingItems=next; S.sub='confirm'; S.question={type:'confirm',dishId:null};
      S.pendingIntent=null;
      response=orderLine(next);
      break;
    }
    case 'confirm_order':{
      if(S.sub!=='confirm'||!S.pendingItems.length||S.question?.type!=='confirm'||
         (request.dishId&&S.pendingItems.length===1&&request.dishId!==S.pendingItems[0].dishId)){invalid=true;break;}
      const combined=basket([...S.orderedItems,...S.pendingItems]);
      if(!combined){invalid=true;break;}
      response=orderLine(S.pendingItems,true);
      S.orderedItems=combined; S.pendingItems=[]; S.sub='served'; S.question=null;
      done('M4');events.push({type:'timecut',scene:'servido',jp:'しばらくして',es:'Un rato después',delay:400});
      break;
    }
    case 'cancel_order':
      if(S.sub==='confirm'&&(!request.dishId||S.pendingItems.some(item=>item.dishId===request.dishId))){
        S.pendingItems=[];S.sub=S.done.M4?'served':S.done.M1?'seated':'entry';S.question=null;
      }else invalid=true;
      break;
    case 'ask_bill':
      if(!S.orderedItems.length||S.pendingItems.length){invalid=true;break;}
      if(S.sub!=='bill') events.push({type:'scene',scene:'cuenta',delay:0});
      S.sub='bill';S.question=null;
      {
        const bill=totalYen(S.orderedItems);
        const spoken=moneyReading(bill);
        response=line(`お会計{かいけい}|は|${bill}|円{えん}|です。`,`La cuenta es de ${bill} yenes.`);
        if(spoken){response.kana=`おかいけいは${spoken}えんです。`;response.romaji=`Okaikei wa ${romajiOf(spoken)} en desu.`;}
      }
      if(request.farewell===true){finish();response=appendResponse(response,line('ありがとうございました。','Muchas gracias por su visita.'));}
      break;
    case 'farewell':
      if(S.sub==='bill') finish();
      break;
    case 'none':
    case 'clarify':
    case 'help':break;
    default:invalid=true;
  }
  if(['none','clarify','help'].includes(action)||invalid){
    if(S.question?.type==='confirm'&&S.pendingItems.length) continuation=orderLine(S.pendingItems);
    else if(S.question?.type==='verify'&&S.pendingIntent) continuation=verification(S.pendingIntent);
    else if(S.question?.type==='offer_order'&&dish(S.question.dishId)){
      const suggested=dish(S.question.dishId);
      continuation=line(`${suggested.m}|を|ご注文{ちゅうもん}|ですか？`,`¿Quiere pedir ${suggested.es}?`);
    }
    else if(S.question?.type==='menu') continuation=line('メニュー|を|ご覧{らん}|に|なりますか？','¿Quiere ver la carta?');
    else if(S.question?.type==='party'&&!request.question) continuation=line('何名様{なんめいさま}|ですか。','¿Cuántas personas son?');
    else if((S.sub==='seated'||S.sub==='entry')&&!S.question&&!request.question){
      S.question={type:'recommendation',dishId:null};
      continuation=line('おすすめ|は|いかがですか。','¿Quiere una recomendación?');
    }
  }
  if(verified&&!invalid){S.pendingIntent=null;if(S.question?.type==='verify') S.question=null;}
  if(!invalid&&!response&&!continuation){
    const next=question(request.question);
    if(next&&!['confirm','verify','offer_order'].includes(next.type)){
      S.question=next.type==='ingredient'?{...next,dishId:next.dishId??S.selDish}:next;
    }
  }
  const firstPending=S.pendingItems[0], firstOrdered=S.orderedItems[0];
  const progress={...S,pendDish:firstPending?.dishId??null,pendQty:firstPending?.quantity??1,
    ordered:firstOrdered?.dishId??null,orderedQty:firstOrdered?.quantity??1,totalYen:totalYen(S.orderedItems)};
  return {
    progress,invalid,response,continuation,
    rules:{user_analysis:{intent:invalid?'clarify':action,missions_detected:completed,dish_id:target?.id??null},
      tutor:{has_error:false},events,end_scene:S.ended},
  };
}

export function appendResponse(response, continuation){
  return Object.fromEntries(['ja','kana','romaji','es'].map(field=>
    [field,[response[field],continuation[field]].filter(Boolean).join(field==='ja'||field==='kana'?'':' ')]));
}

function moneyReading(amount){
  if(amount>=100000) return null;
  const names=['','いち','に','さん','よん','ご','ろく','なな','はち','きゅう'];
  const rank=['','じゅう','ひゃく','せん','まん'];
  return String(amount).split('').reverse().map((digit,index)=>{
    const n=Number(digit);
    if(!n) return '';
    if(index===2) return ({3:'さんびゃく',6:'ろっぴゃく',8:'はっぴゃく'})[n]||`${n===1?'':names[n]}ひゃく`;
    if(index===3) return ({3:'さんぜん',8:'はっせん'})[n]||`${n===1?'':names[n]}せん`;
    return (index===1&&n===1?'':names[n])+rank[index];
  }).reverse().join('')||'ぜろ';
}
