import { readFile } from 'node:fs/promises';
import { request } from 'node:https';

const caFile = new URL('./certs/gigachat-ca.pem', import.meta.url);
let certificates: string | undefined;

/** Trust the provider's CA for this transport only. HTTPS still validates the host and chain. */
export const gigaFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.protocol !== 'https:' || !['ngw.devices.sberbank.ru:9443', 'api.giga.chat'].includes(url.host)) {
    throw new Error('Unexpected GigaChat address');
  }
  certificates ??= await readFile(caFile, 'utf8');
  const body = String(init?.body ?? '');
  const headers = Object.fromEntries(new Headers(init?.headers));
  headers['content-length'] = String(Buffer.byteLength(body));
  return new Promise<Response>((resolve, reject) => {
    const req = request(url, { method: init?.method, headers, ca: certificates, signal: init?.signal ?? undefined }, (res) => {
      const status = res.statusCode ?? 502;
      // Do not forward credentials in redirects.
      if (status >= 300 && status < 400) {
        res.destroy();
        reject(new Error('Unexpected redirect from GigaChat'));
        return;
      }
      if (status === 204 || status === 205) {
        res.destroy();
        resolve(new Response(null, { status }));
        return;
      }
      const iterator = res[Symbol.asyncIterator]();
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const chunk = await iterator.next();
          if (chunk.done) controller.close();
          else controller.enqueue(chunk.value);
        },
        cancel() { res.destroy(); },
      });
      resolve(new Response(stream, { status }));
    });
    req.on('error', reject);
    req.end(body);
  });
};
