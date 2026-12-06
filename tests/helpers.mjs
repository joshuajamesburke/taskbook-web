/* tests/helpers.mjs — a clean workspace for each test, so every test starts and ends with the same state. */
import { state, addProject } from '../src/store.js';

const DEFAULTS = structuredClone({ ...state.settings });

/** An empty account: just the Inbox, default settings, no memory or conversations. */
export function freshState() {
  Object.assign(state, { tasks: [], projects: [], sections: [], labels: [], filters: [], activity: [] });
  state.settings = structuredClone(DEFAULTS);
  state.memory = { notes: [], lastPrefAt: 0 };
  state.chat = { threads: [], activeId: null };
  state.incoming = { items: [], skipped: [], seen: [], skippedItems: [] };
  addProject({ name: 'Inbox', color: 'sky', inbox: true, order: -1 });
  return state;
}

/** Everything a test could have changed, to compare before and after. */
export const fingerprint = () => JSON.stringify({ tasks: state.tasks, projects: state.projects, labels: state.labels, settings: state.settings, memory: state.memory });
