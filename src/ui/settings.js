/* ---------------------------------------------------------------
   settings.js — preferences, working hours, AI provider, data.
   --------------------------------------------------------------- */
import { el, icon, DOW, fmtDur, hhmmToMin, relTime } from '../util.js';
import { state, save, emit, resetAll } from '../store.js';
import { modal, toast, confirmDialog, segmented } from './shell.js';
import { sync, signIn, signOut, onSyncChange } from '../sync.js';

export function openSettings(tab = 'general') {
  const s = state.settings;
  const body = el('div');
  const tabs = el('div', { class: 'ai-tabs modal-tabs' });
  const PAGES = [['general', 'General'], ['hours', 'Working hours'], ['ai', 'Assistant'], ['account', 'Sync'], ['data', 'Data']];
  let cur = tab;

  const draw = () => {
    tabs.replaceChildren(...PAGES.map(([id, label]) => el('button', {
      class: 'ai-tab' + (id === cur ? ' on' : ''), onClick: () => { cur = id; draw(); },
    }, label)));
    body.replaceChildren({ general, hours, ai, account, data }[cur]());
  };
  const unsubscribe = onSyncChange(() => { if (cur === 'account') draw(); });

  const commit = () => { save(); emit(); };
  const field = (label, node, hint) => el('div', { class: 'field' }, el('label', {}, label), node, hint ? el('div', { class: 'hint' }, hint) : null);
  const num = (key, min, max, step = 1) => el('input', {
    class: 'inp', type: 'number', value: s[key], min, max, step,
    onChange: (e) => { s[key] = clampNum(+e.target.value, min, max); commit(); },
  });
  const clampNum = (v, a, b) => Math.max(a, Math.min(b, v || a));

  function general() {
    return el('div', {},
      field('Theme', segmented([{ label: 'Dark', value: 'dark' }, { label: 'Light', value: 'light' }], s.theme, (v) => {
        s.theme = v; document.documentElement.dataset.theme = v; commit(); draw();
      })),
      field('Week starts on', segmented([{ label: 'Sunday', value: 0 }, { label: 'Monday', value: 1 }], s.weekStart, (v) => { s.weekStart = v; commit(); draw(); })),
      field('Daily goal (tasks)', num('dailyGoal', 1, 50)),
      field('Weekly goal (tasks)', num('weeklyGoal', 1, 300)),
      field('Completed tasks', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.showCompleted, onChange: (e) => { s.showCompleted = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Show completed tasks in lists'))),
    );
  }

  function hours() {
    const dayToggles = el('div', { class: 'flex wrap' }, ...DOW.map((d, i) => el('button', {
      class: 'btn sm' + (s.workDays.includes(i) ? ' primary' : ' ghost'),
      onClick: () => { s.workDays = s.workDays.includes(i) ? s.workDays.filter((x) => x !== i) : [...s.workDays, i].sort(); commit(); draw(); },
    }, d)));
    const time = (key) => el('input', { class: 'inp', type: 'time', value: s[key], onChange: (e) => { s[key] = e.target.value; commit(); } });
    return el('div', {},
      field('Working days', dayToggles),
      el('div', { class: 'field-row' },
        el('div', { class: 'grow' }, field('Start', time('workStart'))),
        el('div', { class: 'grow' }, field('End', time('workEnd')))),
      el('div', { class: 'field-row' },
        el('div', { class: 'grow' }, field('Lunch starts', el('input', { class: 'inp', type: 'time', value: s.lunch.start, onChange: (e) => { s.lunch.start = e.target.value; commit(); } }))),
        el('div', { class: 'grow' }, field('Lunch length (min)', el('input', { class: 'inp', type: 'number', value: s.lunch.len, min: 0, max: 180, onChange: (e) => { s.lunch.len = +e.target.value; commit(); } })))),
      field('Realistic capacity per day (minutes)', num('dailyCapMin', 30, 900, 15),
        `The scheduler and every capacity warning use this, not the length of your working day. ${fmtDur(s.dailyCapMin)} out of a ${fmtDur(Math.max(0, hhmmToMin(s.workEnd) - hhmmToMin(s.workStart)))} day leaves room for the meetings and interruptions that always arrive.`),
      field('Deep-work ceiling per day (minutes)', num('deepWorkCapMin', 30, 600, 15),
        'Sustained concentration has a daily limit. Past it, the scheduler pushes further deep work to the next day rather than stacking it.'),
      field('Break between blocks (minutes)', num('breakMin', 0, 60, 5)),
    );
  }

  function ai() {
    const keyInput = el('input', {
      class: 'inp', type: 'password', value: s.apiKey, placeholder: 'sk-ant-…', spellcheck: 'false',
      onChange: (e) => { s.apiKey = e.target.value.trim(); commit(); },
    });
    return el('div', {},
      el('div', { class: 'card2' }, el('div', { class: 'c2b' },
        'Every assistant feature runs on-device by default — decomposition, the plan review, the fallacy detector and the scheduler are all local, deterministic and work offline. Adding a Claude API key swaps in the model for the parts where judgement helps: breakdowns of unusual work, extra findings a rule cannot express, and note extraction. The local engine stays as the fallback if a call fails.')),
      field('Engine', segmented([{ label: 'On-device', value: 'local' }, { label: 'Claude API', value: 'api' }], s.aiMode, (v) => { s.aiMode = v; commit(); draw(); })),
      s.aiMode === 'api' ? field('API key', keyInput, 'Stored in this browser only, and sent directly to api.anthropic.com. A key in a browser is visible to anything running on this page — use a scoped key you can revoke.') : null,
      s.aiMode === 'api' ? field('Model', el('select', {
        class: 'inp', onChange: (e) => { s.model = e.target.value; commit(); },
      }, ...['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001'].map((m) => el('option', { value: m, selected: s.model === m }, m)))) : null,
      field('Automatic review', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.autoCritique, onChange: (e) => { s.autoCritique = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Surface high-severity plan problems without being asked'))),
    );
  }

  function account() {
    if (!sync.user) {
      const email = el('input', { class: 'inp', type: 'email', placeholder: 'you@example.com', autocomplete: 'email', spellcheck: 'false' });
      const send = el('button', {
        class: 'btn primary', onClick: async () => {
          const v = email.value.trim();
          if (!v) { email.focus(); return; }
          send.disabled = true;
          try { await signIn(v); toast(`Sign-in link sent to ${v}`); }
          catch (err) { toast('Could not send the link: ' + err.message); }
          finally { send.disabled = false; }
        },
      }, 'Send sign-in link');
      email.addEventListener('keydown', (e) => { if (e.key === 'Enter') send.click(); });
      return el('div', {},
        el('div', { class: 'card2' }, el('div', { class: 'c2b' },
          'Sign in to keep a copy of your taskbook in your account and pick it up on other devices. This browser stays the working copy, so everything still works offline; changes upload a moment after you make them. Your Claude API key is never uploaded.')),
        field('Email', email, 'A sign-in link is emailed to you — no password. Open it in this browser to finish.'),
        send,
      );
    }
    const status = {
      off: 'Connecting…',
      syncing: 'Syncing…',
      synced: sync.lastSyncedAt ? `Synced ${relTime(sync.lastSyncedAt)}` : 'Synced',
      error: `Sync failed: ${sync.error}`,
    }[sync.status];
    return el('div', {},
      field('Signed in as', el('div', {}, sync.user.email), status),
      field('Sign out', el('button', {
        class: 'btn ghost', onClick: async () => {
          try { await signOut(); toast('Signed out. Your tasks stay in this browser.'); }
          catch (err) { toast('Could not sign out: ' + err.message); }
        },
      }, 'Sign out'), 'Stops syncing this browser. The copy in your account is kept.'),
    );
  }

  function data() {
    return el('div', {},
      field('Export', el('button', {
        class: 'btn ghost', onClick: () => {
          const blob = new Blob([JSON.stringify({ tasks: state.tasks, projects: state.projects, sections: state.sections, labels: state.labels, filters: state.filters, settings: state.settings }, null, 2)], { type: 'application/json' });
          const a = el('a', { href: URL.createObjectURL(blob), download: `taskbook-${new Date().toISOString().slice(0, 10)}.json` });
          document.body.append(a); a.click(); a.remove();
        },
      }, icon('download'), 'Download JSON'), sync.user
        ? 'Everything lives in this browser\'s localStorage, with a copy synced to your account.'
        : 'Everything lives in this browser\'s localStorage. Export before clearing site data.'),
      field('Import', el('input', {
        class: 'inp', type: 'file', accept: '.json', onChange: async (e) => {
          const f = e.target.files[0]; if (!f) return;
          try {
            const d = JSON.parse(await f.text());
            if (!Array.isArray(d.tasks)) throw new Error('no tasks array');
            if (!(await confirmDialog({ title: 'Replace everything?', message: `This will replace your current ${state.tasks.length} tasks with ${d.tasks.length} from the file.`, confirmLabel: 'Import', danger: true }))) return;
            Object.assign(state, { tasks: d.tasks, projects: d.projects || [], sections: d.sections || [], labels: d.labels || [], filters: d.filters || [] });
            if (d.settings) Object.assign(state.settings, d.settings);
            save(); emit(); toast('Imported');
          } catch (err) { toast('Could not read that file: ' + err.message); }
        },
      })),
      el('div', { class: 'hr' }),
      field('Reset', el('button', {
        class: 'btn danger',
        onClick: async () => {
          const message = sync.user
            ? 'All tasks, projects and settings in this browser will be erased. You are signed in, so your account copy loads again when the page reopens — sign out first to erase this browser only.'
            : 'All tasks, projects and settings will be erased and the demo data reloaded. This cannot be undone.';
          if (await confirmDialog({ title: 'Delete everything?', message, confirmLabel: 'Erase', danger: true })) resetAll();
        },
      }, icon('trash'), 'Erase all data')),
      el('div', { class: 'hint' }, `${state.tasks.length} tasks · ${state.projects.length} projects · ${state.labels.length} labels · ${state.filters.length} filters`),
    );
  }

  draw();
  const m = modal({
    title: 'Settings', icon: 'settings', wide: true, onClose: unsubscribe,
    body: el('div', {}, tabs, body),
    footer: [el('button', { class: 'btn primary', onClick: () => m.close() }, 'Done')],
  });
}
