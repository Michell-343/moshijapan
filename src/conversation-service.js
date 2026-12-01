/**
 * Punto de conexión del backend. Escritura y voz transcrita entregan
 * el mismo objeto { text, channel, scenario, session } a sendTurn.
 * Un adaptador remoto enviará el turno y aplicará la respuesta validada
 * al estado local. La transcripción y la síntesis se conectan aquí.
 */
function restaurantEndpoint(kind){
  // Usa la primera etiqueta <meta name="restaurant-text-api"> con contenido.
  const configured=[...document.querySelectorAll('meta[name="restaurant-text-api"]')]
    .map(meta=>meta.content.trim()).find(Boolean);
  if(configured) return kind==='text'?configured:new URL('help',new URL(configured,window.location.href)).href;
  return window.origin==='null'?'':`/api/restaurant/${kind}`;
}

const NO_BACKEND='No hay servidor de conversación en esta dirección. GitHub Pages solo publica archivos; '+
  'despliega el servidor Node (por ejemplo en Render) y abre la app desde allí o escribe su URL en index.html.';

async function postJSON(endpoint,body,signal){
  let response;
  try{
    response=await fetch(endpoint,{
      method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',
      body:JSON.stringify(body),signal,
    });
  }catch(error){
    if(signal?.aborted) throw error;
    throw new Error('No se pudo conectar con el servidor de conversación. Si usa un plan gratuito, '+
      'puede tardar un minuto en despertar: espera y vuelve a enviar.');
  }
  const data=await response.json().catch(()=>null);
  if(!response.ok){
    if(!data&&[404,405].includes(response.status)) throw new Error(NO_BACKEND);
    throw new Error(data?.error||`El servidor de conversación respondió con error ${response.status}.`);
  }
  return data;
}

const conversation = {
  async help(text,word){
    const endpoint=restaurantEndpoint('help');
    if(!endpoint) throw new Error('Abre la app desde el servidor para consultar esta ayuda.');
    const data=await postJSON(endpoint,{text,word});
    if(!data?.answer) throw new Error('No se pudo consultar la ayuda.');
    return data.answer;
  },
  async sendTurn({text, channel, scenario, session, signal}) {
    if(scenario!=='restaurant') return freeTurn(text,session,session.write);
    if(channel!=='text') return processTurn(text,session);

    const history=session.msgs.filter(message=>message.t==='me'||message.t==='waiter').slice(-12)
      .map(message=>({
        role:message.t==='me'?'user':'assistant',
        content:(message.original??message.text??(message.remote||message.kana?message.m:plain(message.m))).slice(0,1000),
      }));
    const progress={};
    for(const field of ['done','bonus','sub','pendQty','orderedQty','awaitWhich','turns','fail','greeted','slow','question','pendingItems','orderedItems','pendingIntent']){
      progress[field]=session[field];
    }
    for(const field of ['selDish','pendDish','ordered']) progress[field]=session[field]?.id??null;
    for(const field of ['lastW','pendingQuestion']){
      const line=session[field];
      progress[field]=line?{m:line.m?.slice(0,500),es:line.es?.slice(0,500)??''}:null;
    }
    const endpoint=restaurantEndpoint('text');
    if(!endpoint) throw new Error('Abre la app desde el servidor de Deepgram para enviar mensajes.');
    const data=await postJSON(endpoint,{text,history,progress},signal);
    const {answer,progress:updated,rules}=data||{};
    if(typeof answer?.ja!=='string'||!answer.ja.trim()||!rules||updated?.turns!==progress.turns+1){
      throw new Error('El servidor no devolvió una respuesta válida para este turno.');
    }
    signal?.throwIfAborted();
    if(session.turns!==progress.turns) throw new Error('El turno ya se aplicó o la conversación cambió.');
    const line={m:answer.ja,kana:answer.kana,romaji:answer.romaji,es:answer.es,remote:true};
    for(const field of ['done','bonus','sub','pendQty','orderedQty','pendingQuestion','awaitWhich','turns','fail','greeted','slow','ended','question','pendingItems','orderedItems','pendingIntent','totalYen']){
      session[field]=updated[field];
    }
    for(const field of ['selDish','pendDish','ordered']) session[field]=MENU.find(d=>d.id===updated[field])||null;
    for(const expression of updated.expr){
      if(!session.expr.some(item=>item.m===expression.m)) session.expr.push(expression);
    }
    session.lastW=line;
    return {...rules,replies:[line],sofia:rules.sofia||[],followup:null};
  },

  async transcribe({sample}) {
    return {text:plain(sample.m), m:sample.m, sim:true};
  },

  synthesize(utterance) {
    window.speechSynthesis.speak(utterance);
  }
};
