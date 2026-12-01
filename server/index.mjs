import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deepgramTurn } from './deepgram.mjs';
import { restaurantContext, applyRestaurantAction, appendResponse } from './restaurant-rules.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf',
};
const publicFile = /^(?:index\.html|src\/[^/]+|RECURSOS\/(?:3\.Escenarios|4\. iconos|6\.Tipografia_fuente)\/[^/]+)$/;

function reply(response, status, data) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function readTurn(request, help) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 32768) return null;
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (help) {
    if (typeof data?.text !== 'string' || !data.text.trim() || data.text.length > 700 ||
        (data.word!==undefined&&(typeof data.word!=='string'||!data.word||data.word.length>80||!data.text.includes(data.word)))) return null;
    return {text:data.text,history:[],word:data.word};
  }
  if (typeof data?.text !== 'string' || !data.text.trim() || data.text.length > 1000 ||
      !Array.isArray(data.history) || data.history.length > 12 ||
      !data.progress || JSON.stringify(data.progress).length > 4500) return null;
  if (!data.history.every(message =>
    ['user', 'assistant'].includes(message?.role) &&
    typeof message.content === 'string' && message.content.length <= 1000)) return null;
  return data;
}

// APP_ORIGIN admite varios orígenes separados por comas, sin barra final.
function parseOrigins(value) {
  return new Set(String(value || '').split(',').map(item => item.trim().replace(/\/+$/, '')).filter(Boolean));
}

export function createApp({ key, allowedOrigin, turn = deepgramTurn } = {}) {
  let live = 0;
  let recent = [];
  const allowed = parseOrigins(allowedOrigin);
  return createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (path === '/api/health') {
        response.setHeader('Cache-Control', 'no-store');
        return reply(response, 200, { ok: true, deepgramKey: Boolean(key) });
      }
      const help = path === '/api/restaurant/help';
      if (path === '/api/restaurant/text' || help) {
        const origin = request.headers.origin;
        // Detrás de un hosting con HTTPS (Render, Railway, etc.) el navegador envía https://,
        // aunque el proxy entregue la petición a Node por http.
        const host = request.headers['x-forwarded-host'] || request.headers.host;
        const ownOrigins = [`http://${host}`, `https://${host}`];
        if (!origin || (!ownOrigins.includes(origin) && !allowed.has(origin))) {
          console.warn(`Origen rechazado: ${origin || '(sin cabecera Origin)'}. Si es tu app, añádelo a APP_ORIGIN.`);
          return reply(response, 403, { error: 'El origen de la aplicación no está autorizado.' });
        }
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Vary', 'Origin');
        response.setHeader('Cache-Control', 'no-store');
        if (request.method === 'OPTIONS') {
          response.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' });
          return response.end();
        }
        if (request.method !== 'POST') return reply(response, 405, { error: 'Método no permitido.' });
        if (!key) return reply(response, 503, { error: 'Falta configurar DEEPGRAM_API_KEY en el servidor.' });
        const input = await readTurn(request,help).catch(() => null);
        if (!input) return reply(response, 400, { error: 'Escribe un mensaje de hasta 1000 caracteres.' });
        const result = help ? {context:{ayuda:true,palabra:input.word}} : restaurantContext(input.progress);
        if (!result) return reply(response, 400, { error: 'El turno no coincide con el estado del restaurante.' });
        const now = Date.now();
        recent = recent.filter(start => now - start < 60000);
        if (live >= 4 || recent.length >= 30) {
          return reply(response, 429, { error: 'Hay muchos turnos en curso. Espera un momento y vuelve a intentar.' });
        }
        const controller = new AbortController();
        const disconnect = () => controller.abort();
        response.once('close', disconnect);
        if (response.destroyed) return;
        recent.push(now);
        live++;
        try {
          const { text, history } = input;
          const answer = await turn({ key, text, history, state: result.context, signal: controller.signal });
          if (typeof answer?.ja !== 'string' || !answer.ja.trim()) {
            return reply(response, 502, { error: 'El servidor no recibió texto japonés para este turno.' });
          }
          if (help) {
            if (!answer.es || (!input.word&&!answer.romaji)) {
              return reply(response, 502, {error:'La ayuda llegó incompleta. Intenta de nuevo.'});
            }
            return reply(response, 200, {answer});
          }
          const {action,sofia,...dialogue}=answer;
          const {progress,rules,invalid,response:turnReply,continuation}=applyRestaurantAction(result.state,action,text);
          if(invalid) {
            const alternatives={
              ask_ingredient:{ja:'どの料理ですか。',kana:'どのりょうりですか。',romaji:'Dono ryōri desu ka.',es:'¿Sobre qué plato preguntas?'},
              cancel_order:{ja:'かしこまりました。',kana:'かしこまりました。',romaji:'Kashikomarimashita.',es:'Entendido.'},
            };
            const clarification=Object.hasOwn(alternatives,action?.type)?alternatives[action.type]:
              {ja:'すみません。もう一度お願いします。',kana:'すみません。もういちどおねがいします。',romaji:'Sumimasen. Mō ichido onegai shimasu.',es:'Disculpa. ¿Puedes aclarar lo que necesitas?'};
            return reply(response,200,{answer:continuation?appendResponse(clarification,continuation):clarification,progress,rules});
          }
          if(action?.type==='help'&&sofia) rules.sofia=[sofia];
          return reply(response, 200, { answer:turnReply||(continuation?appendResponse(dialogue,continuation):dialogue), progress, rules });
        } catch (error) {
          if (!controller.signal.aborted) console.error('Turno fallido:', error?.message || error);
          return reply(response, 502, { error: error.message || 'Nakamura no pudo responder.' });
        } finally {
          live--;
          response.off('close', disconnect);
        }
      }

      const name = path === '/' ? 'index.html' : path.slice(1);
      const type = contentTypes[extname(name)];
      const file = resolve(root, name);
      if (!['GET', 'HEAD'].includes(request.method) || !publicFile.test(name) || !type ||
          !file.startsWith(resolve(root) + sep) || !(await stat(file).catch(() => null))?.isFile()) {
        return reply(response, 404, { error: 'Archivo no encontrado.' });
      }
      response.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
      if (request.method === 'HEAD') return response.end();
      const stream = createReadStream(file);
      stream.on('error', () => response.destroy());
      stream.pipe(response);
    } catch {
      reply(response, 400, { error: 'No se pudo procesar la solicitud.' });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  // Los hostings asignan PORT y necesitan que el servidor escuche en todas las interfaces.
  const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const key = process.env.DEEPGRAM_API_KEY?.trim();
  if (!key) console.warn('Falta DEEPGRAM_API_KEY: el modo Escribir responderá con error 503.');
  createApp({ key, allowedOrigin: process.env.APP_ORIGIN })
    .listen(port, host, () => console.log(`Japonés inmersivo en http://${host}:${port}`));
}
