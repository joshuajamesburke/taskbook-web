/* ---------------------------------------------------------------
   llm.js — optional Claude API adapter.
   The app ships with a fully offline heuristic engine; when the user
   supplies an API key in Settings, these calls take over and the
   heuristic output becomes the fallback if the request fails.
   --------------------------------------------------------------- */
import { state } from '../store.js';

const ENDPOINT = 'https://api.anthropic.com/v1/messages';

export const llmReady = () => state.settings.aiMode === 'api' && !!state.settings.apiKey?.trim();

/**
 * Ask Claude for a JSON object matching `schemaHint`.
 * @returns {Promise<object>} parsed JSON
 */
export async function askJSON({ system, prompt, schemaHint, maxTokens = 2000, temperature = 0.4 }) {
  if (!llmReady()) throw new Error('LLM not configured');
  const body = {
    model: state.settings.model || 'claude-opus-5',
    max_tokens: maxTokens,
    temperature,
    system: (system || '') + `\n\nRespond with a single JSON object and nothing else. Shape:\n${schemaHint}`,
    messages: [{ role: 'user', content: prompt }],
  };
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': state.settings.apiKey.trim(),
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  return extractJSON(text);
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
