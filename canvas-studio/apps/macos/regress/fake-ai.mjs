// Regress «ai» (tools/regress-macos.mjs): a fake OpenAI-compatible API on 127.0.0.1:8787 for «Настройки → Нейросеть».
// Only the key «sk-test» and the model «fake-model»; streams a small page, answers JSON to the small requests.
import { createServer } from 'node:http';
const page = '<!DOCTYPE html><html><head><style>body{margin:0;font-family:Inter}.hero{display:flex;flex-direction:column;gap:16px;padding:48px;background:#eef}h1{margin:0;font-size:40px}</style></head><body><main class="hero"><h1>Кофейня «Зерно»</h1><p>Свежая обжарка каждый день</p><button>Заказать</button></main></body></html>';
const log = [];
createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': req.headers.origin ?? '*', 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'POST' };
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const json = JSON.parse(body || '{}');
    log.push({ path: req.url, auth: req.headers.authorization, model: json.model, stream: json.stream, reasoning: 'reasoning' in json });
    console.log('REQ ' + JSON.stringify(log.at(-1)));
    if (req.headers.authorization !== 'Bearer sk-test') return res.writeHead(401, { ...cors, 'Content-Type': 'application/json' }).end('{"error":{"message":"bad key"}}');
    if (json.model !== 'fake-model') return res.writeHead(404, { ...cors, 'Content-Type': 'application/json' }).end('{"error":{"message":"no model"}}');
    const sys = json.messages[0].content;
    let answer;
    const ids = () => json.messages[1].content.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l).id);
    if (sys.includes('name layers')) answer = JSON.stringify({ names: Object.fromEntries(ids().map((id) => [id, 'Кнопка «Купить»'])) });
    else if (sys.includes('UX copywriter')) answer = JSON.stringify({ texts: Object.fromEntries(ids().map((id) => [id, 'Новый текст'])) });
    else if (sys.includes('presentation coach')) answer = '{"notes":"Расскажите о главном."}';
    else answer = page;
    if (!json.stream) return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: answer } }] }));
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
    const parts = answer.match(/.{1,40}/gs);
    let i = 0;
    const t = setInterval(() => {
      if (i < parts.length) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: parts[i++] } }] })}\n\n`);
      else { res.end('data: [DONE]\n\n'); clearInterval(t); }
    }, 30);
  });
}).listen(8787, '127.0.0.1', () => console.log('fake ai on 8787'));
