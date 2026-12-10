# Reminders, push and offline

**Modules:** `src/reminders.js`, `sw.js`, `manifest.webmanifest`, `worker/push.js`, `worker/push.sql`.
**Settings:** Settings → Reminders.

## Goals

1. Taskbook speaks up before a timed task or a time block starts, and once in the morning with the day ahead.
2. **The plan is made on the laptop and the phone buzzes.** Reminders arrive with every Taskbook tab closed.
3. A reminder is never stale. Move a task and its reminder moves with it, with no bookkeeping.
4. The app opens offline once it has been visited.

## Nothing is stored per reminder

`upcoming(from, days)` works out every reminder from the tasks each time it is called:

- a task with a due **time**, at `remind` minutes before (the task's own `t.remind`, otherwise
  `settings.remindBefore`, 10 by default, `null` for off; `false` on a task turns it off for that task);
- each **time block**, at the same offset (`remindBlocks`);
- the **morning summary** at `settings.remindDaily` (`'08:00'`; `''` turns it off). An empty day sends nothing.

Each reminder has a key: the task id, the start time and the offset (`t_abc@2026-11-12T14:00-10`), or `day@2026-11-12` for the morning summary. That key is used as the notification's tag, so the
same reminder arriving twice (from the timer *and* a push) replaces itself instead of stacking.

Because reminders are derived, **every writer of `due` and `timeBlock` is covered**: the scheduler, a drag,
Assist, Todoist, Google. Don't add reminder calls to mutations.

## Two ways one is shown

```mermaid
flowchart LR
  subgraph open["A tab is open"]
    T[20 s timer: check] --> V{tab visible?}
    V -- yes --> TO[toast]
    V -- no --> N[notification]
  end
  subgraph closed["Every tab is closed"]
    U[any signed-in device:<br/>upload the coming week on change] --> R[(reminders)]
    C[Worker cron, every minute] --> R
    C --> P[Web Push to push_subs]
    P --> SW[sw.js shows it]
  end
```

1. **While a tab is open:** a 20-second timer. If the user is looking, it shows a toast; if not, a notification.
   A reminder found up to 3 minutes late still shows. Later than that it would only confuse.
2. **When every tab is closed:** any signed-in device uploads the coming 7 days of reminders
   (`POST /api/push/schedule`, replaced whole, at most 100) whenever they change. It does this whether or not
   it shows notifications itself. The Worker's cron (every minute, `sendDue`) sends what has come due to the
   account's devices in `push_subs` and deletes it from `reminders`.

**What is per device and what syncs:** `remindBefore`, `remindBlocks` and `remindDaily` are settings and sync.
The browser's permission, this device's off switch, what has already fired and its push endpoint are per device
(`localStorage['taskbook.remind']`), because the permission is.

## Asking for permission

The first reminder a device *could* have shown earns one toast offering to turn reminders on. It never appears
during the guided start. An iPhone allows notifications only from the Home Screen app, so on iOS Safari
Settings → Reminders says that instead of offering a button that can't work.

## The service worker (`sw.js`)

- **Network first, then cache**, for every same-origin GET except `/api/*`. With no build step there is no
  precache list. Instead the page sends the list of what it actually loaded (`warm`), so one visit is enough to
  open offline.
- **Don't make it cache-first.** A module graph mixed from two deploys breaks in ways that are hard to diagnose,
  and a slow load is better than that.
- A redirect or an error never replaces a good cached copy.
- A push shows one notification. Clicking it opens the app on that task.

`manifest.webmanifest` makes the app installable (`start_url: /app`). Settings → Reminders shows an Install button
where the browser offers one.

## Alternatives considered

| Option | Why not |
|---|---|
| A reminder row per task, written on every change | Every writer would have to keep it in step, and a missed one is a reminder at the wrong time. Deriving them means only the upload has to happen. |
| Notification Triggers / scheduled local notifications | Not available in browsers that ship today. |
| Only the open-tab timer | Then reminders only work while Taskbook is open, which defeats goal 2. |
| A push library on the Worker | Workers can't run Node's `web-push`. `push.js` is 84 lines of WebCrypto, checked against the RFC's test vector. |
