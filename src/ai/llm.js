/* ---------------------------------------------------------------
   llm.js — which model answers, and the calls to it.
   By default that is Taskbook's shared key (Gemini through the
   Worker's /api/ai, for signed-in users, within a daily allowance).
   A user may supply their own Claude or Gemini key instead. With
   neither, or when a call fails, the on-device engine's result is
   used, which is why that engine has to keep working. (This began as
   an optional key-only adapter; the shared key came later.)
   --------------------------------------------------------------- */
import { state } from '../store.js';
import { sync, supabaseToken } from '../sync.js';
import { memoryText } from './memory.js';
import { count } from '../metrics.js';

const CLAUDE_ENDPOINT = 'https://api.anthropic.com/v1/messages';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash'];

/** Which provider is configured right now, or null for the on-device engine. */
export function provider() {
  const s = state.settings;
  // The shared assistant runs on Taskbook's own key, so it needs an account to bill the allowance to.
  if (s.aiMode === 'shared') return sync.user ? 'shared' : null;
  if (s.aiMode === 'claude' || s.aiMode === 'api') return s.apiKey?.trim() ? 'claude' : null;   // 'api' predates Gemini
  if (s.aiMode === 'gemini') return s.geminiKey?.trim() ? 'gemini' : null;
  return null;
}

/** What the shared assistant last reported: which model answered, and how much of the day is spent. */
export const sharedLimit = { reached: false, at: 0, model: null, used: 0, limit: 0, unlimited: false };
export const llmReady = () => !!provider();

/** Why the last call fell back to the on-device engine — callers swallow the error, so it is kept here. */
export const llmStatus = { lastError: null, at: 0, provider: null };

/**
 * Ask the configured model for a JSON object matching `schemaHint`.
 * @returns {Promise<object>} parsed JSON
 */
export async function askJSON(opts) {
  const p = provider();
  if (!p) throw new Error('LLM not configured');
  // What Assist knows about the user rides at the top of every prompt, so each command follows it. The
  // prompt, not the system text: the shared Worker trims the system text, and the notes must survive.
  const mem = memoryText();
  if (mem) opts = { ...opts, prompt: `${mem}\n\n${opts.prompt}` };
  count(`ai_${p}`);
  const t0 = Date.now();
  try {
    const ask = { shared: askShared, gemini: askGemini, claude: askClaude }[p];
    let out = extractJSON(await ask(opts));
    if (state.settings.thinkMore && opts.check !== false && worthChecking(out)) out = await secondLook(ask, opts, out);
    const took = Date.now() - t0;
    count(took < 4000 ? 'ai_fast' : took < 10000 ? 'ai_ok' : 'ai_slow');
    llmStatus.lastError = null; llmStatus.at = Date.now(); llmStatus.provider = p;
    return out;
  } catch (e) {
    llmStatus.lastError = e.message || String(e); llmStatus.at = Date.now(); llmStatus.provider = p;
    count('ai_fail');
    throw e;
  }
}

/** A minimal live call, so a misconfigured key reports itself instead of silently falling back. */
export async function testProvider() {
  const p = provider();
  if (!p) throw new Error('No API key set for the selected engine');
  const res = await askJSON({
    system: 'You are a connection test.',
    prompt: 'Reply with {"ok": true} and nothing else.',
    schemaHint: '{"ok":boolean}',
    maxTokens: 256,
  });
  const model = {
    shared: sharedLimit.model || 'Taskbook\'s model',
    gemini: state.settings.geminiModel || GEMINI_MODELS[0],
    claude: state.settings.model || CLAUDE_MODELS[0],
  }[p];
  return { provider: p === 'shared' ? 'Taskbook' : p, model, reply: res, used: p === 'shared' ? sharedLimit.used : 0, limit: p === 'shared' ? sharedLimit.limit : 0 };
}

/** Files the models read natively. Plain text never gets this far — it is inlined into the prompt. */
export const ATTACHMENT_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const claudeBlock = ({ mimeType, data }) => (mimeType === 'application/pdf'
  ? { type: 'document', source: { type: 'base64', media_type: mimeType, data } }
  : { type: 'image', source: { type: 'base64', media_type: mimeType, data } });

const jsonInstruction = (system, schemaHint) =>
  `${system || ''}\n\nRespond with a single JSON object and nothing else. Shape:\n${schemaHint}`;

/** Taskbook's own assistant: the key stays in the Worker, and each account has a daily allowance. */
async function askShared({ system, prompt, schemaHint, maxTokens = 1600, temperature = 0.4, attachments = [] }) {
  const jwt = await supabaseToken();
  if (!jwt) throw new Error('sign in to use Taskbook\'s assistant');
  const res = await fetch('/api/ai', {
    method: 'POST',
    headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      system: jsonInstruction(system, schemaHint), prompt, maxTokens, temperature,
      think: state.settings.thinkMore ? 'high' : 'low',      // the Worker only accepts these two
      attachments: attachments.map(({ mimeType, data }) => ({ mimeType, data })),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) {
    sharedLimit.reached = true; sharedLimit.at = Date.now();
    count('ai_limit');
    throw new Error(data.error || 'daily assistant limit reached');
  }
  if (!res.ok) throw new Error(data.error || `assistant unavailable (HTTP ${res.status})`);
  Object.assign(sharedLimit, { reached: false, model: data.model || null, used: data.used || 0, limit: data.limit || 0, unlimited: !!data.unlimited });
  return data.text;
}

/* Current Claude models think adaptively and reject sampling settings (a temperature is a 400), so depth is
   set with effort alone: each model's own default, or xhigh when the user has asked Assist to think harder.
   Thinking comes out of max_tokens, so it gets the room the API recommends for a call that isn't streamed.
   Opus and Sonnet also take the server-side fallback, which re-runs a request a model declines on one that
   will answer it; Haiku doesn't offer it. */
async function askClaude({ system, prompt, schemaHint, attachments = [] }) {
  const model = CLAUDE_MODELS.includes(state.settings.model) ? state.settings.model : CLAUDE_MODELS[0];
  const fallback = !model.startsWith('claude-haiku');
  const res = await fetch(CLAUDE_ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': state.settings.apiKey.trim(),
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    body: JSON.stringify({
      model,
      max_tokens: 16000,
      ...(state.settings.thinkMore ? { output_config: { effort: 'xhigh' } } : {}),
      ...(fallback ? { fallbacks: 'default' } : {}),
      system: jsonInstruction(system, schemaHint),
      messages: [{
        role: 'user',
        content: attachments.length
          ? [...attachments.map(claudeBlock), { type: 'text', text: prompt }]
          : prompt,
      }],
    }),
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  if (data.stop_reason === 'refusal') throw new Error('Claude declined this request');
  // thinking and fallback blocks come first; only the text blocks are the answer
  return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

async function askGemini({ system, prompt, schemaHint, maxTokens = 2000, temperature = 0.4, attachments = [] }) {
  const s = state.settings;
  const model = s.geminiModel || GEMINI_MODELS[0];
  const res = await fetch(`${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    // The key travels as a header: the ?key= form ends up in history, proxies and server logs.
    headers: { 'content-type': 'application/json', 'x-goog-api-key': s.geminiKey.trim() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: jsonInstruction(system, schemaHint) }] },
      contents: [{
        role: 'user',
        parts: [...attachments.map(({ mimeType, data }) => ({ inlineData: { mimeType, data } })), { text: prompt }],
      }],
      generationConfig: {
        temperature,
        // Thinking tokens come out of this budget, so leave headroom or the answer is truncated away.
        maxOutputTokens: Math.max(maxTokens, 1024) + (s.thinkMore ? 8192 : 2048),
        responseMimeType: 'application/json',   // Gemini emits JSON natively rather than being asked to in the prompt
        // 3.x models always think; LOW is the least every model in the list accepts (3.8 rejects MINIMAL),
        // HIGH when the user has asked Assist to think harder.
        thinkingConfig: { thinkingLevel: s.thinkMore ? 'HIGH' : 'LOW' },
      },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gemini API ${res.status}: ${String(data.error?.message || '').slice(0, 200)}`);
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts || []).map((p) => p.text).filter(Boolean).join('');
  // A thinking model can spend the whole budget before answering; the caller falls back to the local engine.
  if (!text) throw new Error(`Gemini returned no text (${candidate?.finishReason || 'no candidates'})`);
  return text;
}

/* ---------------- thinking harder ----------------
   With Settings → Assistant → Think harder on, every model reasons for longer (above), and an answer that
   creates or changes something is only a draft: a second call looks it over against the request, the
   user's notes, the dates and their real pace, and returns it corrected. Nothing about this shows in the
   conversation; the answer is simply better. What comes back goes through the same validation as any
   answer, so the second look can't loosen anything, and if it fails the draft stands. Plain answers and
   question cards don't get one, so a question costs one call, not two. */
const NOT_WORK = new Set(['questions', 'remember', 'forget', 'unsure']);
const worthChecking = (out) => !out.questions?.length
  && Object.entries(out).some(([k, v]) => !NOT_WORK.has(k) && Array.isArray(v) && v.length);

const SECOND_LOOK = `You are checking a draft answer from Taskbook's assistant before the user sees it. Check it hard, the
way a careful colleague would, and fix what is wrong:
- Does it do what the user actually asked, all of it, and nothing they didn't ask for?
- Are dates right against today's date, and do times fit their working hours and busy calendar?
- Do estimates match how long their tasks really take, where that is given?
- Does it follow every note under "About this user"?
- Are task titles concrete next actions? Does anything duplicate a task they already have?
- Does it use only ids that exist, and keep to the schema?
- Is something they would obviously need missing, or is anything vague or wrong?
- Would its tasks actually help with this user's real piece of work, or are they steps anyone could write, resting
  on guesses about what the work involves?
Return the corrected answer in exactly the same JSON shape as the draft. If it is already right, return it as
it is. Never add deletions the user didn't ask for.`;
// Only Ask, before it has asked about a request, may turn a draft built on guesses into questions.
const MAY_ASK = `If its tasks would rest on guesses that decide whether they help, replace them: empty "actions", and
"questions" asked the way the instructions say, for what is missing (their own words, or the document itself).`;
const NO_ASK = 'Never add questions the draft didn\'t have.';

async function secondLook(ask, opts, draft) {
  try {
    const checked = extractJSON(await ask({
      ...opts,
      system: `${SECOND_LOOK}\n${opts.askable ? MAY_ASK : NO_ASK}`,
      prompt: [
        'Instructions the draft was written under:', '<<<', String(opts.system || '').slice(0, 12000), '>>>',
        'Input it was given:', '<<<', String(opts.prompt || '').slice(0, 40000), '>>>',
        'The draft:', JSON.stringify(draft),
      ].join('\n'),
      temperature: 0.2,
    }));
    // Questions where asking isn't allowed would be dropped, and its emptied actions with them: the user would get
    // neither the answer nor a question. The draft stands.
    if (!opts.askable && checked.questions?.length && !draft.questions?.length) return draft;
    return { ...draft, ...checked };              // whatever the check left out keeps the draft's version
  } catch {
    return draft;
  }
}

export function extractJSON(text) {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1] : text;
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}');
  if (start < 0 || end < 0) throw new Error('No JSON in model response');
  return JSON.parse(raw.slice(start, end + 1));
}

/** Compact, token-cheap serialisation of context for the model. */
export function serializeTasks(tasks, { withIds = true } = {}) {
  return tasks.map((t) => [
    withIds ? t.id : null,
    t.content,
    t.due?.date ? 'due ' + t.due.date + (t.due.time ? ' ' + t.due.time : '') : null,
    t.deadline ? 'deadline ' + t.deadline : null,
    t.priority < 4 ? 'P' + t.priority : null,
    t.duration ? t.duration + 'min' : null,
    t.labels?.length ? '@' + t.labels.join(' @') : null,
    t.dependsOn?.length ? 'after:' + t.dependsOn.join(',') : null,
  ].filter(Boolean).join(' | ')).join('\n');
}
