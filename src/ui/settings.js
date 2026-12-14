/* ---------------------------------------------------------------
   settings.js — preferences, working hours, AI provider, data.
   --------------------------------------------------------------- */
import { setMetrics } from '../metrics.js';
import { el, icon, DOW, fmtDur, hhmmToMin, relTime, colorOf } from '../util.js';
import { state, save, emit, resetAll, inbox, projectTree, addNote, updateNote, removeNote } from '../store.js';
import { modal, toast, confirmDialog, segmented } from './shell.js';
import { sync, signIn, renderGoogleButton, signOut, onSyncChange, isTrial } from '../sync.js';
import { saveBlock } from './save.js';
import { todoist, connectTodoist, disconnectTodoist, setTodoistProject, flushTodoist, onTodoistChange } from '../todoist.js';
import { CLAUDE_MODELS, GEMINI_MODELS, testProvider, llmStatus, sharedLimit } from '../ai/llm.js';
import { calibration } from '../ai/engine.js';
import { canvas, canvasMeta, connectCanvas, disconnectCanvas, syncCanvas, onCanvasChange } from '../canvas.js';
import { gmail, gmailConnected, connectGmail, disconnectGmail, scanGmail, onGmailChange } from '../gmail.js';
import { llmReady } from '../ai/engine.js';
import { remind, OFFSETS, offsetLabel, enableReminders, disableReminders, testReminder, install, onRemindChange } from '../reminders.js';
import { gcal, connectGcal, disconnectGcal, syncGcal, preloadGis, onGcalChange, needsOwnClientId, busyStatus, recheckEvents } from '../gcal.js';

export function openSettings(tab = 'general') {
  const s = state.settings;
  const body = el('div');
  const tabs = el('div', { class: 'ai-tabs modal-tabs' });
  const PAGES = [['general', 'General'], ['hours', 'Working hours'], ['remind', 'Reminders'], ['ai', 'Assistant'], ['account', 'Sync'], ['todoist', 'Todoist'], ['calendar', 'Calendar'], ['canvas', 'Canvas'], ['email', 'Email'], ['data', 'Data']];
  let cur = tab;

  const draw = () => {
    tabs.replaceChildren(...PAGES.map(([id, label]) => el('button', {
      class: 'ai-tab' + (id === cur ? ' on' : ''), onClick: () => { cur = id; draw(); },
    }, label)));
    body.replaceChildren({ general, hours, remind: remindPage, ai, account, todoist: todoistPage, calendar: calendarPage, canvas: canvasPage, email: emailPage, data }[cur]());
  };
  const unsubscribers = [
    onSyncChange(() => { if (cur === 'account') draw(); }),
    onTodoistChange(() => { if (cur === 'todoist') draw(); }),
    onGcalChange(() => { if (cur === 'calendar') draw(); }),
    onCanvasChange(() => { if (cur === 'canvas') draw(); }),
    onGmailChange(() => { if (cur === 'email') draw(); }),
    onRemindChange(() => { if (cur === 'remind') draw(); }),
  ];
  const unsubscribe = () => unsubscribers.forEach((f) => f());

  const commit = () => { save(); emit(); };
  const closeTo = (type) => { state.ui.view = { type }; state.ui.selectedTask = null; m.close(); emit(); };
  const field = (label, node, hint) => el('div', { class: 'field' }, el('label', {}, label), node, hint ? el('div', { class: 'hint' }, hint) : null);
  const num = (key, min, max, step = 1) => el('input', {
    class: 'inp', type: 'number', value: s[key], min, max, step,
    onChange: (e) => { s[key] = clampNum(+e.target.value, min, max); commit(); },
  });
  const clampNum = (v, a, b) => Math.max(a, Math.min(b, v || a));

  function general() {
    return el('div', {},
      field('Theme', segmented([{ label: 'Light', value: 'light' }, { label: 'Dark', value: 'dark' }, { label: 'System', value: 'system' }], s.theme, async (v) => {
        s.theme = v; (await import('../main.js')).applyTheme(v); commit(); draw();
      })),
      field('Week starts on', segmented([{ label: 'Sunday', value: 0 }, { label: 'Monday', value: 1 }], s.weekStart, (v) => { s.weekStart = v; commit(); draw(); })),
      field('Daily goal (tasks)', num('dailyGoal', 1, 50)),
      field('Weekly goal (tasks)', num('weeklyGoal', 1, 300)),
      field('Completed tasks', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.showCompleted, onChange: (e) => { s.showCompleted = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Show completed tasks in lists'))),
      field('Usage counts', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.metrics !== false, onChange: (e) => setMetrics(e.target.checked) }),
        el('span', { class: 'small' }, 'Count which features get used, so Taskbook can be improved')),
        'Numbers only, never what your tasks say or what you tell Assist. Off, nothing more is counted and what has been recorded for your account is deleted. The privacy page has the full list.'),
      field('Guided start', el('button', {
        class: 'btn ghost', onClick: () => { m.close(); import('./onboard.js').then((x) => x.runOnboarding()); },
      }, icon('compass'), 'Run it again'), 'The questions a new account starts with: what you use Taskbook for, your hours and connections. Your tasks stay as they are.'),
      field('Assist tour', el('button', {
        class: 'btn ghost', onClick: () => { m.close(); import('./tour.js').then((x) => { x.restartTour(); toast('The Assist tour is back in the sidebar.'); }); },
      }, icon('assist'), 'Show it again'), 'Six things Assist can do, each tried on your own tasks, from the sidebar.'),
    );
  }

  /* Reminders: the account's choices (how long before, the morning summary) sync; whether this device shows
     notifications at all is its own, because the browser's permission is. */
  function remindPage() {
    const p = remind.permission;
    const status = !remind.supported
      ? (remind.ios && !remind.installed
        ? 'On iPhone and iPad, notifications need Taskbook on your Home Screen: tap Share, then Add to Home Screen, and open it from there.'
        : 'This browser has no notifications, so reminders can’t show here.')
      : p === 'denied' ? 'Notifications are blocked for Taskbook in this browser. Allow them in the site’s settings, then come back.'
      : !remind.on ? 'Off on this device.'
      : remind.push ? 'On. This device gets reminders even when Taskbook is closed.'
      : 'On, while Taskbook is open in a tab.';
    const sel = (value, options, onPick) => el('select', { class: 'inp', onChange: (e) => onPick(e.target.value) },
      ...options.map(([v, label]) => el('option', { value: v, selected: String(v) === String(value) }, label)));
    return el('div', {},
      field('On this device', el('div', { class: 'flex wrap' },
        remind.on
          ? el('button', { class: 'btn ghost', onClick: () => disableReminders() }, 'Turn off')
          : el('button', { class: 'btn primary', disabled: !remind.supported || p === 'denied', onClick: () => enableReminders() }, icon('bell'), 'Turn on notifications'),
        remind.on ? el('button', { class: 'btn ghost', onClick: async () => {
          const how = await testReminder();
          toast(how === 'push' ? 'Sent. It should arrive in a few seconds, even with this tab closed.' : 'Sent. Look for it where your notifications appear.');
        } }, 'Send a test') : null), status),
      field('Remind me', sel(s.remindBefore ?? 'off', [...OFFSETS.map((m) => [m, offsetLabel(m)]), ['off', 'Never']],
        (v) => { s.remindBefore = v === 'off' ? null : +v; commit(); }),
        'Before a task with a set time starts. A task can have its own, in its details.'),
      field('Time blocks', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.remindBlocks !== false, onChange: (e) => { s.remindBlocks = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Remind me before each time block too'))),
      field('Morning summary', el('div', { class: 'flex wrap' },
        el('label', { class: 'flex clickable' },
          el('input', { type: 'checkbox', checked: !!s.remindDaily, onChange: (e) => { s.remindDaily = e.target.checked ? '08:00' : ''; commit(); draw(); } }),
          el('span', { class: 'small' }, 'What’s on today, at')),
        el('input', { class: 'inp time-inp', type: 'time', value: s.remindDaily || '08:00', disabled: !s.remindDaily,
          onChange: (e) => { if (e.target.value) { s.remindDaily = e.target.value; commit(); } } })),
        'How many tasks the day holds and the first few. A day with nothing on it sends nothing.'),
      field('Install', remind.installed
        ? el('div', { class: 'small muted' }, 'Taskbook is installed on this device.')
        : remind.installable
          ? el('button', { class: 'btn ghost', onClick: () => install() }, icon('download'), 'Install Taskbook')
          : el('div', { class: 'small muted' }, remind.ios
            ? 'In Safari, tap Share, then Add to Home Screen.'
            : 'Use your browser’s menu: Install Taskbook, or Add to Home Screen on a phone.'),
        'Installed, Taskbook opens in its own window from your dock or home screen, and opens without a connection.'),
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
    const keyField = (key, placeholder) => el('input', {
      class: 'inp', type: 'password', value: s[key], placeholder, spellcheck: 'false',
      onChange: (e) => { s[key] = e.target.value.trim(); commit(); },
    });
    const modelField = (key, models) => el('select', {
      class: 'inp', onChange: (e) => { s[key] = e.target.value; commit(); },
    }, ...models.map((m) => el('option', { value: m, selected: s[key] === m }, m)));

    const testButton = () => {
      const btn = el('button', {
        class: 'btn ghost', onClick: async () => {
          btn.disabled = true;
          btn.replaceChildren('Testing…');
          try {
            const r = await testProvider();
            toast(r.limit ? `${r.provider} answered with ${r.model} · ${r.used} of ${r.limit} calls used today` : `${r.provider} answered — ${r.model} is working`);
          } catch (err) {
            toast(`Test failed: ${err.message}`, { ms: 12000 });
          } finally {
            btn.disabled = false;
            draw();
          }
        },
      }, icon('zap'), 'Test connection');
      return btn;
    };

    return el('div', {},
      el('div', { class: 'card2' }, el('div', { class: 'c2b' },
        'Signed in, the assistant uses Taskbook\'s own model for the parts where judgement helps: breakdowns of unusual work, extra findings a rule cannot express, and note extraction. Everything else — the plan review\'s arithmetic, the fallacy detector and the whole scheduler — is local, deterministic and works offline, and it takes over whenever a model call fails or the daily allowance runs out. Choose On-device to keep every word in this browser, or add your own key for no limit.')),
      field('Engine', segmented([
        { label: 'Taskbook', value: 'shared' },
        { label: 'On-device', value: 'local' },
        { label: 'Claude', value: 'claude' },
        { label: 'Gemini', value: 'gemini' },
      ], s.aiMode, (v) => { s.aiMode = v; s.aiModeChosen = true; commit(); draw(); }),
        s.aiMode === 'shared'
          ? (sync.user
            ? (sharedLimit.reached
              ? 'You have used today\'s assistant calls — it is back on the on-device engine until tomorrow. Adding your own key below removes the limit.'
              : sharedLimit.unlimited                 // known once the Worker has answered this session
                ? `Included, nothing to set up, and this account has no daily limit. ${sharedLimit.used} assistant call${sharedLimit.used === 1 ? '' : 's'} so far today.`
              : isTrial()
                ? 'Included, nothing to set up: 15 assistant calls a day while you try Taskbook, and 25 once you save your work (Settings → Sync). Past that it falls back to the on-device engine until the next day.'
                : 'Included, nothing to set up: 25 assistant calls a day on Taskbook\'s own model. Past that it falls back to the on-device engine until the next day.')
            : 'Sign in (Settings → Sync) to use Taskbook\'s assistant. Signed out, the on-device engine runs instead.')
          : null),

      s.aiMode === 'claude' ? field('Claude API key', keyField('apiKey', 'sk-ant-…'), 'Stored in this browser only, and sent directly to api.anthropic.com. A key in a browser is visible to anything running on this page — use a scoped key you can revoke.') : null,
      s.aiMode === 'claude' ? field('Model', modelField('model', CLAUDE_MODELS)) : null,

      s.aiMode === 'gemini' ? field('Gemini API key', keyField('geminiKey', 'AIza…'), 'From Google AI Studio → Get API key. Stored in this browser only, and sent directly to Google. Free-tier prompts can be used to improve Google\'s products, and your task and project names travel in them — keep private work on Claude or on-device.') : null,
      s.aiMode === 'gemini' ? field('Model', modelField('geminiModel', GEMINI_MODELS), 'Flash models are the fast, free-tier-friendly ones. Which your key covers is shown in AI Studio under rate limits; over the limit, the assistant falls back to the on-device engine.') : null,

      s.aiMode !== 'local' ? field('Connection', testButton(),
        llmStatus.lastError ? `Last call fell back to the on-device engine: ${llmStatus.lastError}` : 'A failed call falls back to the on-device engine, so test the key here to see the real error.') : null,

      field('Automatic review', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.autoCritique, onChange: (e) => { s.autoCritique = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Surface high-severity plan problems without being asked'))),

      field('Think harder', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.thinkMore, onChange: (e) => { s.thinkMore = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Give Assist more time to think before it answers')),
        'Assist reasons for longer, and looks over anything that would change your tasks before showing it, against what you asked, your memory, the dates and how long things really take. Answers come a few seconds later, and on Taskbook’s model an answer that changes tasks uses two of your 25 daily calls.'),

      el('div', { class: 'hr' }),
      field('Memory', memoryList(),
        'What Assist knows about how you work. Every answer follows it. Assist adds to it when you say “remember…”, when it notices a habit, or when you answer one of its questions, and you can change or delete anything here.'),
      field('Learning', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.learn, onChange: (e) => { s.learn = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Learn from how I use Assist: changes I make to the tasks it creates, and follow-ups I keep asking for')),
        'Off, Assist only remembers what you tell it to, and asks no questions about how you work.'),
      field('Time check-ins', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.askActuals, onChange: (e) => { s.askActuals = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Now and then, ask how long a finished task really took')),
        'At most twice a day. The answers tune the estimates Assist gives you.'),
    );
  }

  function memoryList() {
    const notes = state.memory.notes;
    const SOURCE = { told: 'You said', noticed: 'Noticed', asked: 'You answered' };
    const wrap = el('div', { class: 'mem-list' });
    for (const n of notes) {
      const text = el('input', {
        class: 'inp', value: n.text, 'aria-label': 'Memory note',
        onChange: (e) => { if (e.target.value.trim()) updateNote(n.id, e.target.value); else { removeNote(n.id); draw(); } },
      });
      wrap.append(el('div', { class: 'mem-row' }, text,
        el('span', { class: 'mem-src' }, SOURCE[n.source] || ''),
        el('button', { class: 'iconbtn xs', title: 'Forget this', 'aria-label': 'Forget this', onClick: () => { removeNote(n.id); draw(); } }, icon('trash'))));
    }
    if (!notes.length) wrap.append(el('div', { class: 'hint' }, 'Nothing yet. Tell Assist “remember that…”, or add a note below.'));
    wrap.append(el('input', {
      class: 'inp', placeholder: 'Add a note, like “I do focused work best before noon”', 'aria-label': 'Add a memory note',
      onKeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) { addNote(e.target.value, 'told'); draw(); } },
    }));
    const cal = calibration();
    if (cal) wrap.append(el('div', { class: 'hint' }, `Time check-ins so far (real time against the estimate): ${cal}.`));
    if (notes.length) wrap.append(el('div', {}, el('button', {
      class: 'btn sm ghost', onClick: async () => {
        if (!(await confirmDialog({ title: 'Forget everything?', message: 'Assist loses every note about how you work. Your tasks aren’t touched.', confirmLabel: 'Forget all', danger: true }))) return;
        state.memory.notes = []; commit(); draw();
      },
    }, 'Forget everything')));
    return wrap;
  }

  function account() {
    if (isTrial()) {
      return el('div', {},
        el('div', { class: 'card2' }, el('div', { class: 'c2b' },
          'You’re trying Taskbook on an account with no name or email yet, so your tasks are only in this browser. Save them to an account to keep them and pick them up on your other devices. Nothing you’ve made changes, and there’s no password.')),
        field('Save your work', saveBlock(), 'Google or an emailed link. Either one keeps this same account, with everything in it.'),
        el('div', { class: 'hr' }),
        field('End the trial', el('button', {
          class: 'btn ghost', onClick: async () => {
            const ok = await confirmDialog({
              title: 'End the trial?',
              message: 'Your tasks stay in this browser, and come along if you sign in here later. The trial itself can’t be opened again.',
              confirmLabel: 'End it',
            });
            if (!ok) return;
            try { await signOut(); } catch (err) { toast('Could not end it: ' + err.message); }
          },
        }, 'End the trial'), 'Back to the sign-in screen, for an account you already have.'),
      );
    }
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

      const withCalendar = el('input', { type: 'checkbox', checked: true });
      // Google renders its own button; both this and the calendar consent stay on our domain.
      const google = el('div', { class: 'gbtn' });
      renderGoogleButton(google, {
        dark: (document.documentElement.dataset.theme || (s.theme === 'system' ? (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light') : s.theme)) === 'dark',
        onSignedIn: () => { if (withCalendar.checked) connectGcal().catch((e) => toast(`Calendar not connected: ${e.message}`)); },
      }).catch((err) => google.replaceChildren(el('div', { class: 'hint' }, `Google sign-in unavailable (${err.message}) — use the email link below.`)));

      return el('div', {},
        el('div', { class: 'card2' }, el('div', { class: 'c2b' },
          'Sign in to keep a copy of your taskbook in your account and pick it up on other devices. This browser stays the working copy, so everything still works offline; changes upload a moment after you make them. Your API keys are never uploaded.')),
        field('Google', el('div', {}, google,
          el('label', { class: 'flex clickable mt-8' }, withCalendar,
            el('span', { class: 'small' }, 'Also sync my Google Calendar'))),
          'Signing in asks Google once; with the box ticked, connecting the calendar asks a second time. Both screens name taskbook.me. Untick it to sign in only — the calendar can be connected later from the Calendar tab.'),
        el('div', { class: 'hr' }),
        field('Email instead', email, 'A sign-in link is emailed to you — no password. Open it in this browser to finish.'),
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

  function todoistPage() {
    if (!todoist.user) {
      const token = el('input', { class: 'inp', type: 'password', placeholder: 'Paste your API token', spellcheck: 'false', autocomplete: 'off' });
      const go = el('button', {
        class: 'btn primary', onClick: async () => {
          const v = token.value.trim();
          if (!v) { token.focus(); return; }
          go.disabled = true;
          try { await connectTodoist(v); toast('Connected to Todoist'); }
          catch (err) { toast('Could not connect: ' + err.message); }
          finally { go.disabled = false; }
        },
      }, 'Connect');
      token.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
      return el('div', {},
        el('div', { class: 'card2' }, el('div', { class: 'c2b' },
          'Keep the projects you pick in step with Todoist, both ways. Changes here reach Todoist a few seconds later; changes there arrive while Taskbook is open, and catch up the next time you open it. Edited in both places at once, the Taskbook copy wins.')),
        field('API token', token, 'In Todoist, open Settings → Integrations → Developer and copy the API token. It stays in this browser and is never uploaded to your Taskbook account.'),
        go,
      );
    }

    const status = {
      syncing: 'Sending changes…',
      idle: todoist.error || (todoist.lastAt ? `Up to date · last sent ${relTime(todoist.lastAt)}` : 'Up to date'),
      error: `Stopped: ${todoist.error}`,
    }[todoist.status];

    const chosen = new Set(s.todoistProjects || []);
    const rows = [];
    const row = (p, depth) => rows.push(el('label', { class: 'flex clickable', style: { paddingLeft: depth * 16 + 'px' } },
      el('input', {
        type: 'checkbox', checked: chosen.has(p.id), onChange: async (e) => {
          const on = e.target.checked;
          if (on) {
            const n = state.tasks.filter((t) => t.projectId === p.id && !t.completed && !t.todoist?.id).length;
            const ok = !n || await confirmDialog({
              title: `Send “${p.name}” to Todoist?`,
              message: `${n} open task${n === 1 ? '' : 's'} will be added to Todoist now. Changes follow automatically from then on.`,
              confirmLabel: 'Send',
            });
            if (!ok) { e.target.checked = false; return; }
          }
          setTodoistProject(p.id, on);
          draw();
        },
      }),
      el('span', { class: 'dot', style: { background: colorOf(p.color) } }),
      el('span', { class: 'small' }, p.name)));
    const walk = (pid, depth) => projectTree(pid).forEach((p) => { row(p, depth); walk(p.id, depth + 1); });
    if (inbox()) row(inbox(), 0);
    walk(null, 0);

    return el('div', {},
      field('Connected as', el('div', {}, todoist.user.name || todoist.user.email), status),
      field('Projects to send', el('div', { class: 'check-list' }, ...rows),
        'Unticking a project stops sending its changes. Tasks already in Todoist stay there.'),
      el('div', { class: 'field flex' },
        el('button', { class: 'btn ghost', onClick: () => flushTodoist() }, icon('refresh'), 'Send now'),
        el('button', {
          class: 'btn ghost', onClick: () => { disconnectTodoist(); toast('Disconnected. Nothing was removed from Todoist.'); },
        }, 'Disconnect')),
    );
  }

  function calendarPage() {
    preloadGis().catch(() => {});   // so the Google window can open straight from the click
    const signIn = (label, prompt, cls = 'btn primary') => {
      const btn = el('button', {
        class: cls, disabled: needsOwnClientId() && !s.gcalClientId, onClick: async () => {
          btn.disabled = true;
          try { await connectGcal({ prompt }); toast('Connected to Google Calendar'); }
          catch (err) { toast(`Could not connect: ${err.message}`, { ms: 10000 }); }
          finally { btn.disabled = false; }
        },
      }, label);
      return btn;
    };

    if (gcal.status === 'off') {
      const clientId = el('input', {
        class: 'inp', value: s.gcalClientId, placeholder: '…apps.googleusercontent.com', spellcheck: 'false',
        onChange: (e) => { s.gcalClientId = e.target.value.trim(); commit(); draw(); },
      });
      return el('div', {},
        el('div', { class: 'card2' }, el('div', { class: 'c2b' },
          'Time blocks appear on a “Taskbook” calendar in Google Calendar, and moving or deleting one there moves or clears it here. The scheduler also reads when your main calendar is busy, so it never plans work on top of a meeting. Taskbook only writes to its own calendar, and sees your other events as busy or free — never their titles.')),
        // A deployment with its own client id asks nobody for one: Connect is the whole setup.
        needsOwnClientId() ? field('OAuth client ID', clientId,
          `This copy of Taskbook has no client ID of its own. In Google Cloud Console: enable the Google Calendar API, create an OAuth client ID of type “Web application”, and add ${location.origin} as an authorised JavaScript origin.`) : null,
        signIn('Connect Google Calendar', 'consent'),
      );
    }

    const status = {
      idle: gcal.lastAt ? `Up to date · last synced ${relTime(gcal.lastAt)}` : 'Connected',
      syncing: 'Syncing…',
      expired: gcal.server
        ? 'Reconnecting to Google…'
        : 'Google sign-ins last an hour in a browser app. Taskbook renews on your next click — or reconnect here.',
      error: `Stopped: ${gcal.error}`,
    }[gcal.status];

    return el('div', {},
      field('Google Calendar', el('div', {}, 'Writing to the “Taskbook” calendar'), status),
      gcal.status === 'expired' ? el('div', { class: 'field' }, signIn('Reconnect', '')) : null,
      field('Meetings', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.gcalBusy, onChange: (e) => { s.gcalBusy = e.target.checked; commit(); emit(); recheckEvents(); draw(); } }),
        el('span', { class: 'small' }, 'Show my busy time, and plan around it')),
        (() => {
          const b = busyStatus();
          if (!s.gcalBusy) return 'Taskbook ignores your calendars entirely.';
          if (!b.checkedAt) return 'Nothing read yet — press Sync now.';
          return `${b.count} busy period${b.count === 1 ? '' : 's'} found over the next ${b.days} days, checked ${relTime(b.checkedAt)}. They show as grey “Busy” blocks in the calendar. Taskbook is told only that the time is taken — never the event, who is in it, or where.`;
        })()),

      s.gcalBusy && busyStatus().calendars.length ? field('Calendars to read',
        el('div', { class: 'check-list' }, ...busyStatus().calendars.map((c) => {
          const picked = s.gcalCalendars || [];
          const on = picked.length ? picked.includes(c.id) : (c.primary || c.shown);
          return el('label', { class: 'flex clickable' },
            el('input', {
              type: 'checkbox', checked: on, onChange: (e) => {
                const current = new Set(picked.length ? picked : busyStatus().calendars.filter((x) => x.primary || x.shown).map((x) => x.id));
                if (e.target.checked) current.add(c.id); else current.delete(c.id);
                s.gcalCalendars = [...current];
                commit(); recheckEvents(); draw();
              },
            }),
            el('span', { class: 'small' }, c.name + (c.primary ? ' · main' : '')));
        })),
        'Shared and school calendars appear here too. Taskbook reads only their busy times.') : null,
      field('Timed tasks', el('label', { class: 'flex clickable' },
        el('input', { type: 'checkbox', checked: s.gcalTimedTasks, onChange: (e) => { s.gcalTimedTasks = e.target.checked; commit(); } }),
        el('span', { class: 'small' }, 'Also add tasks that have a due time, not just time blocks')),
        'Moving one of those events in Google Calendar moves the task\'s time here.'),
      el('div', { class: 'field flex' },
        el('button', { class: 'btn ghost', onClick: () => syncGcal() }, icon('refresh'), 'Sync now'),
        el('button', {
          class: 'btn ghost', onClick: () => { disconnectGcal(); toast('Disconnected. The Taskbook calendar and its events stay in Google Calendar.'); },
        }, 'Disconnect')),
    );
  }

  function canvasPage() {
    const c = canvasMeta();
    const feed = el('input', { class: 'inp', placeholder: 'https://school.instructure.com/feeds/calendars/user_….ics', spellcheck: 'false', autocomplete: 'off' });
    const base = el('input', { class: 'inp', placeholder: 'https://school.instructure.com', spellcheck: 'false', autocomplete: 'off', value: c.base });
    const token = el('input', { class: 'inp', type: 'password', placeholder: 'Paste the token', spellcheck: 'false', autocomplete: 'off' });
    const connect = (label, cls, read) => {
      const btn = el('button', {
        class: cls, onClick: async () => {
          const args = read();
          if (!args) return;
          btn.disabled = true;
          try {
            const r = await connectCanvas(args);
            toast(r?.added ? `Canvas connected · ${r.added} assignment${r.added > 1 ? 's' : ''} in Incoming` : `Canvas connected · ${r?.total || 0} assignment${r?.total === 1 ? '' : 's'} found, nothing new due`);
          } catch (err) { toast(`Could not connect: ${err.message}`, { ms: 10000 }); }
          finally { btn.disabled = false; draw(); }
        },
      }, label);
      return btn;
    };
    const fromFeed = () => {
      const v = feed.value.trim();
      if (!/^https:\/\/.+\.ics(\?.*)?$/i.test(v)) { toast('That doesn’t look like a Canvas feed link. It starts with https:// and ends in .ics'); feed.focus(); return null; }
      return { feed: v };
    };
    const fromToken = () => {
      const b = base.value.trim(), t = token.value.trim();
      if (!/^https:\/\/[^/]+/i.test(b)) { toast('Enter your school’s Canvas address, starting with https://'); base.focus(); return null; }
      if (!t) { token.focus(); return null; }
      return { base: b, token: t };
    };
    const tokenFields = (cls) => el('div', {},
      field('Canvas address', base),
      field('Access token', token, 'In Canvas, open Account → Settings and choose New access token. It adds whether you have handed work in, so submitted assignments tick themselves off. Some schools turn tokens off; the feed link works everywhere.'),
      connect(c.token ? 'Replace token' : 'Connect with a token', cls, fromToken));
    const stored = 'Links and tokens stay in this browser and are never uploaded to your account, so connect again on another device. What you accept or skip follows you everywhere.';

    if (!c.feed && !c.token) {
      return el('div', {},
        el('div', { class: 'card2' }, el('div', { class: 'c2b' },
          'Bring your Canvas assignments into Taskbook. New ones wait in Incoming until you accept them, and an accepted one follows Canvas: when a due date changes, the task moves with it.')),
        field('Calendar feed link', feed, 'In Canvas, open Calendar and choose Calendar Feed (bottom right), then copy the link. Works at any school, and gives titles, courses and due dates.'),
        el('div', { class: 'field' }, connect('Connect Canvas', 'btn primary', fromFeed)),
        el('div', { class: 'hr' }),
        el('div', { class: 'hint' }, 'Or, for submission status too:'),
        tokenFields('btn ghost'),
        el('div', { class: 'hint mt-16' }, stored));
    }

    const status = {
      syncing: 'Checking…',
      idle: canvas.lastAt ? `Up to date · checked ${relTime(canvas.lastAt)}` : 'Connected',
      error: `Stopped: ${canvas.error}`,
    }[canvas.status] || 'Connected';
    return el('div', {},
      field('Canvas', el('div', {}, c.token ? `Reading ${c.base.replace(/^https:\/\//, '')} with your access token` : 'Reading your calendar feed'), status),
      el('div', { class: 'field flex' },
        el('button', {
          class: 'btn ghost', onClick: async () => {
            try { const r = await syncCanvas({ manual: true }); toast(r?.added ? `${r.added} new in Incoming` : 'Nothing new from Canvas'); }
            catch (err) { toast(`Canvas: ${err.message}`, { ms: 9000 }); }
          },
        }, icon('refresh'), 'Check now'),
        el('button', { class: 'btn ghost', onClick: () => closeTo('incoming') }, icon('incoming'), 'Open Incoming'),
        el('button', {
          class: 'btn ghost', onClick: () => { disconnectCanvas(); toast('Canvas disconnected. Tasks you accepted stay.'); draw(); },
        }, 'Disconnect')),
      c.token ? null : el('div', {},
        el('div', { class: 'hr' }),
        el('div', { class: 'hint mb-12' }, 'Add an access token and handed-in work ticks itself off here too.'),
        tokenFields('btn ghost')),
      el('div', { class: 'hint mt-16' }, stored));
  }

  function emailPage() {
    if (!gmailConnected()) {
      const btn = el('button', {
        class: 'btn primary', disabled: !sync.user, onClick: async () => {
          btn.disabled = true;
          try { await connectGmail(); }
          catch (err) { toast(`Could not connect: ${err.message}`, { ms: 10000 }); btn.disabled = false; }
        },
      }, icon('mail'), 'Connect Gmail');
      return el('div', {},
        el('div', { class: 'card2' }, el('div', { class: 'c2b' },
          'Every few hours, Taskbook reads the new email in your Gmail primary inbox and Assist picks out the real to-dos: deadlines, requests made of you, forms to send back. They wait in Incoming until you accept them. Taskbook can only read your email. It can’t send, delete or change anything in Gmail.')),
        el('div', { class: 'field' }, btn),
        llmReady() ? null : el('div', { class: 'hint' }, 'Reading email needs Assist’s AI: Taskbook’s model, or your own key in Settings → Assistant.'),
        el('div', { class: 'hint' }, 'Each check that finds new email uses one of Assist’s daily calls. The emails go to the assistant’s model to be read, and Taskbook keeps only the tasks it suggests, with the sender and subject. While Google reviews Taskbook’s Gmail access, its sign-in screen may say the app isn’t verified yet.'));
    }
    const status = {
      scanning: 'Reading new email…',
      idle: gmail.lastScan ? `Checked ${relTime(gmail.lastScan)} · next check within a few hours` : 'Connected · the first check runs shortly',
      error: `Stopped: ${gmail.error}`,
      off: 'Connected',
    }[gmail.status];
    return el('div', {},
      field('Gmail', el('div', {}, 'Reading new email in your primary inbox'), status),
      el('div', { class: 'field flex' },
        el('button', {
          class: 'btn ghost', onClick: async () => {
            try { const n = await scanGmail({ manual: true }); toast(n ? `${n} possible task${n > 1 ? 's' : ''} in Incoming` : 'Nothing new that needs doing'); }
            catch (err) { toast(`Email: ${err.message}`, { ms: 9000 }); }
          },
        }, icon('refresh'), 'Check now'),
        el('button', { class: 'btn ghost', onClick: () => closeTo('incoming') }, icon('incoming'), 'Open Incoming'),
        el('button', {
          class: 'btn ghost', onClick: async () => { await disconnectGmail(); toast('Gmail disconnected. Tasks you accepted stay.'); draw(); },
        }, 'Disconnect')),
      el('div', { class: 'hint' }, 'Disconnecting deletes the Gmail permission Taskbook’s server keeps. Google lists Taskbook under your account’s third-party connections until you remove it there.'));
  }

  function data() {
    return el('div', {},
      field('Export', el('button', {
        class: 'btn ghost', onClick: () => {
          const blob = new Blob([JSON.stringify({ tasks: state.tasks, projects: state.projects, sections: state.sections, labels: state.labels, filters: state.filters, settings: state.settings }, null, 2)], { type: 'application/json' });
          const a = el('a', { href: URL.createObjectURL(blob), download: `taskbook-${new Date().toISOString().slice(0, 10)}.json` });
          document.body.append(a); a.click(); a.remove();
        },
      }, icon('download'), 'Download JSON'), sync.user && !isTrial()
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
          const message = sync.user && !isTrial()
            ? 'All tasks, projects and settings in this browser will be erased. You are signed in, so your account copy loads again when the page reopens — sign out first to erase this browser only.'
            : 'All tasks, projects and settings will be erased and the demo data reloaded. This cannot be undone.';
          if (await confirmDialog({ title: 'Delete everything?', message, confirmLabel: 'Erase', danger: true })) resetAll();
        },
      }, icon('trash'), 'Erase all data')),
      el('div', { class: 'hint' }, `${state.tasks.length} tasks · ${state.projects.length} projects · ${state.labels.length} labels · ${state.filters.length} filters`),
      el('div', { class: 'hint' }, el('a', { href: '/privacy', target: '_blank', rel: 'noopener' }, 'What Taskbook stores, and where')),
    );
  }

  draw();
  const m = modal({
    title: 'Settings', icon: 'settings', wide: true, onClose: unsubscribe,
    body: el('div', {}, tabs, body),
    footer: [el('button', { class: 'btn primary', onClick: () => m.close() }, 'Done')],
  });
}
