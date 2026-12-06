/* tests/model.mjs — a stand-in for the Claude API at the network edge, so Assist's own code runs untouched: each call
   answers with the next queued reply, as Claude would (JSON in a text block), and every request is kept for inspection. */
import { state } from '../src/store.js';

export function fakeModel() {
  const queue = [], requests = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return real(url, init);
    const body = JSON.parse(init.body);
    requests.push({ headers: init.headers, body, prompt: body.messages.at(0).content });
    const next = queue.shift();
    if (next instanceof Response) return next;
    return Response.json({ content: [{ type: 'text', text: JSON.stringify(next ?? { reply: 'ok', actions: [] }) }], stop_reason: 'end_turn' });
  };
  Object.assign(state.settings, { aiMode: 'claude', aiModeChosen: true, apiKey: 'test-key-not-real' });
  return {
    reply: (...answers) => queue.push(...answers),
    requests,
    lastPrompt: () => requests.at(-1)?.prompt,
    restore: () => { globalThis.fetch = real; },
  };
}
