/* ---------------------------------------------------------------
   critique.js — plan review.

   Two independent passes:
     A. STRUCTURAL   — arithmetic and graph properties of the plan
                       (capacity, dependencies, slack, coverage).
     B. REASONING    — informal fallacies and cognitive biases in the
                       prose of goals, task titles and descriptions.

   Every finding carries evidence and, where possible, a one-click fix
   descriptor that applyFix() knows how to execute.
   --------------------------------------------------------------- */
import { state, getTask, childrenOf, blockers, dependents, findCycles, projectFamilyTasks, capacityForDay } from '../store.js';
import { today, addDays, dayDiff, parseYmd, sum, uniq, groupBy, fmtDate, fmtDur } from '../util.js';
import { llmReady, provider, askJSON, serializeTasks } from './llm.js';
import { sanitizeActions } from './chat.js';
import { estimateMinutes, detectArchetype } from './decompose.js';

let seq = 0;
const F = (o) => ({ id: 'f' + (++seq), severity: 'med', category: 'structure', evidence: [], fix: null, ...o });

/* ================================================================
   A. STRUCTURAL PASS
   ================================================================ */
export function structuralPass(tasks, scope = {}) {
  const out = [];
  const active = tasks.filter((t) => !t.completed);
  if (!active.length) return out;

  const project = scope.project || null;
  const deadline = project?.deadline || null;
  const est = (t) => t.duration || estimateMinutes(t.content, detectArchetype(t.content));
  const leaf = (t) => childrenOf(t.id).length === 0;
  const leaves = active.filter(leaf);

  /* ---- 1. Planning fallacy: demand vs. capacity before the deadline ---- */
  const horizon = deadline || active.filter((t) => t.due?.date).map((t) => t.due.date).sort().pop();
  if (horizon && horizon >= today()) {
    const demand = sum(leaves.map(est));
    let capacity = 0;
    for (let d = today(); d <= horizon; d = addDays(d, 1)) capacity += capacityForDay(d);
    if (capacity > 0 && demand > capacity) {
      const over = Math.round(((demand - capacity) / capacity) * 100);
      out.push(F({
        severity: over > 60 ? 'high' : 'med', category: 'estimate',
        code: 'planning-fallacy',
        title: `The plan needs ${fmtDur(demand)} but only ${fmtDur(capacity)} exists before ${fmtDate(horizon)}`,
        why: `Estimated work exceeds available working time by ${over}%. This is the planning fallacy in its plainest form: each task looks feasible in isolation, and the total is never checked. Note also that your estimates are themselves likely optimistic — the usual correction is +30%, which would make the gap wider, not smaller.`,
        detail: `Demand ${fmtDur(demand)} across ${leaves.length} tasks · Capacity ${fmtDur(capacity)} over ${dayDiff(horizon, today()) + 1} days`,
        evidence: leaves.filter((t) => est(t) >= 120).slice(0, 4).map((t) => ({ taskId: t.id, text: `${t.content} — ${fmtDur(est(t))}` })),
        fix: { kind: 'triage', label: 'Show what to cut or move', payload: { taskIds: leaves.map((t) => t.id), overBy: demand - capacity } },
      }));
    } else if (capacity > 0 && demand > capacity * 0.85) {
      out.push(F({
        severity: 'low', category: 'estimate', code: 'no-slack',
        title: 'The plan consumes almost all available time',
        why: `Work fills ${Math.round((demand / capacity) * 100)}% of capacity before ${fmtDate(horizon)}. There is no room for the illness, the interruption, or the task that turns out to be twice as hard — and one of those always happens.`,
        // freeing back to 85% of capacity is the slack the rule asks for
        fix: { kind: 'triage', label: 'Show what could move', payload: { taskIds: leaves.map((t) => t.id), overBy: Math.round(demand - capacity * 0.85) } },
      }));
    }
  }

  /* ---- 2. Missing estimates ---- */
  const noEst = leaves.filter((t) => !t.duration);
  if (leaves.length >= 4 && noEst.length / leaves.length > 0.4) {
    out.push(F({
      severity: 'med', category: 'estimate', code: 'no-estimates',
      title: `${noEst.length} of ${leaves.length} tasks have no time estimate`,
      why: 'A plan without estimates cannot be checked against a calendar, so overcommitment stays invisible until the deadline arrives. Estimates do not need to be right — they need to exist so the total can be compared to reality.',
      evidence: noEst.slice(0, 5).map((t) => ({ taskId: t.id, text: t.content })),
      fix: { kind: 'estimateAll', label: 'Fill in inferred estimates', payload: { taskIds: noEst.map((t) => t.id) } },
    }));
  }

  /* ---- 3. Big rocks with no breakdown ---- */
  const bigRocks = leaves.filter((t) => est(t) >= 180);
  for (const t of bigRocks.slice(0, 4)) {
    out.push(F({
      severity: est(t) >= 360 ? 'high' : 'med', category: 'structure', code: 'big-rock',
      title: `“${trim(t.content)}” is a ${fmtDur(est(t))} block with no sub-steps`,
      why: 'Tasks longer than about three hours get deferred rather than started, because there is no obvious first move. They also hide their own risk: you cannot tell a task is going badly until you are deep inside it.',
      evidence: [{ taskId: t.id, text: t.content }],
      fix: { kind: 'decompose', label: 'Break it down', payload: { taskId: t.id } },
    }));
  }

  /* ---- 4. Vague / non-actionable wording ---- */
  const VAGUE = /^(?:think about|look (?:at|into)|consider|explore|touch base|circle back|deal with|handle|sort out|work on|revisit|follow up on)\b|^(?:misc|stuff|things|notes|admin)$|\b(?:etc\.?|and more|and so on)\b/i;
  const NOVERB = (s) => !/^\s*(?:[a-z]+ed|[a-z]+)\b/i.test(s) || /^(?:[A-Z][a-z]+ )?(?:report|doc|meeting|email|update|thing)s?$/i.test(s.trim());
  const vague = leaves.filter((t) => VAGUE.test(t.content) || (t.content.split(/\s+/).length <= 2 && NOVERB(t.content)));
  if (vague.length) {
    out.push(F({
      severity: 'med', category: 'scope', code: 'vague-task',
      title: `${vague.length} task${vague.length > 1 ? 's are' : ' is'} not a next action`,
      why: 'These describe a topic, not a movement. “Work on the deck” cannot be finished, so it survives every review and quietly blocks whatever depends on it. Rewrite each as a verb plus a visible artefact.',
      evidence: vague.slice(0, 5).map((t) => ({ taskId: t.id, text: t.content })),
      fix: { kind: 'rewriteVague', label: 'Suggest concrete rewrites', payload: { taskIds: vague.map((t) => t.id) } },
    }));
  }

  /* ---- 5. Unbounded scope ---- */
  const UNBOUND = /\b(all|every|everything|entire|fully|complete(?:ly)?|perfect|polish|optimi[sz]e|improve|clean ?up|as needed|ongoing|maintain|whatever)\b/i;
  const unbounded = leaves.filter((t) => UNBOUND.test(t.content) && !t.duration);
  if (unbounded.length >= 2) {
    out.push(F({
      severity: 'med', category: 'scope', code: 'unbounded-scope',
      title: `${unbounded.length} tasks have no stopping condition`,
      why: 'Words like “all”, “fully”, “optimise” and “improve” describe a direction, not a destination. Work like this expands to fill whatever time remains, and it is usually the first thing to blow the schedule.',
      evidence: unbounded.slice(0, 5).map((t) => ({ taskId: t.id, text: t.content })),
      fix: { kind: 'boundScope', label: 'Add stopping conditions', payload: { taskIds: unbounded.map((t) => t.id) } },
    }));
  }

  /* ---- 6. Circular dependencies ---- */
  const cycles = findCycles().filter((c) => c.some((id) => tasks.some((t) => t.id === id)));
  for (const c of cycles.slice(0, 3)) {
    out.push(F({
      severity: 'high', category: 'dependency', code: 'cycle',
      title: 'Circular dependency — nothing in this loop can start',
      why: 'Each of these tasks waits on the next, so the chain has no entry point. One of the links is wrong, or one task needs splitting into the part that can go first and the part that genuinely waits.',
      evidence: c.slice(0, 5).map((id) => ({ taskId: id, text: getTask(id)?.content || id })),
      detail: c.map((id) => getTask(id)?.content || '?').join(' → '),
      fix: { kind: 'breakCycle', label: 'Drop the weakest link', payload: { cycle: c } },
    }));
  }

  /* ---- 7. Deadline inversion: a blocker due after the task it blocks ---- */
  for (const t of active) {
    for (const b of blockers(t)) {
      if (b.due?.date && t.due?.date && b.due.date > t.due.date) {
        out.push(F({
          severity: 'high', category: 'dependency', code: 'deadline-inversion',
          title: `“${trim(t.content)}” is due before the task it depends on`,
          why: `It is scheduled for ${fmtDate(t.due.date)}, but “${trim(b.content)}” — which must finish first — is not due until ${fmtDate(b.due.date)}. One of these two dates is fiction.`,
          evidence: [{ taskId: t.id, text: t.content }, { taskId: b.id, text: `blocked by: ${b.content}` }],
          fix: { kind: 'setDue', label: `Move to ${fmtDate(addDays(b.due.date, 1))}`, payload: { taskId: t.id, date: addDays(b.due.date, 1) } },
        }));
      }
    }
  }

  /* ---- 8. Scheduled work sitting behind an unscheduled blocker ---- */
  const ghostBlocked = active.filter((t) => t.due?.date && dayDiff(t.due.date, today()) <= 7 && blockers(t).some((b) => !b.due?.date));
  if (ghostBlocked.length) {
    const t = ghostBlocked[0], b = blockers(t).find((x) => !x.due?.date);
    out.push(F({
      severity: 'high', category: 'dependency', code: 'ghost-blocker',
      title: `${ghostBlocked.length} scheduled task${ghostBlocked.length > 1 ? 's depend' : ' depends'} on unscheduled work`,
      why: `“${trim(t.content)}” is due ${fmtDate(t.due.date)}, but its blocker “${trim(b.content)}” has no date at all. The commitment is real; the thing it rests on is not on anyone's calendar.`,
      evidence: ghostBlocked.slice(0, 4).map((x) => ({ taskId: x.id, text: `${x.content} ← ${blockers(x).filter((y) => !y.due?.date).map((y) => y.content).join(', ')}` })),
      fix: { kind: 'scheduleBlockers', label: 'Schedule the blockers first', payload: { taskIds: uniq(ghostBlocked.flatMap((x) => blockers(x).filter((y) => !y.due?.date).map((y) => y.id))) } },
    }));
  }

  /* ---- 9. Critical path vs. time remaining ---- */
  if (horizon) {
    const cp = criticalPath(active, est);
    const daysLeft = Math.max(0, dayDiff(horizon, today()) + 1);
    const cpDays = Math.ceil(cp.minutes / Math.max(60, state.settings.dailyCapMin));
    if (cp.chain.length >= 3 && cpDays > daysLeft) {
      out.push(F({
        severity: 'high', category: 'dependency', code: 'critical-path',
        title: `The dependency chain alone needs ${cpDays} days; ${daysLeft} remain`,
        why: 'These tasks are strictly sequential — no amount of parallel effort shortens them. Even with unlimited help, the deadline cannot be met without cutting a link out of this chain or overlapping two of its steps.',
        detail: cp.chain.map((t) => t.content).join(' → '),
        evidence: cp.chain.slice(0, 5).map((t) => ({ taskId: t.id, text: `${t.content} — ${fmtDur(est(t))}` })),
        fix: { kind: 'decompose', label: 'Split the longest link', payload: { taskId: cp.chain.slice().sort((a, b) => est(b) - est(a))[0].id } },
      }));
    }
  }

  /* ---- 10. Overloaded days ---- */
  const byDay = groupBy(active.filter((t) => t.due?.date && t.due.date >= today() && leaf(t)), (t) => t.due.date);
  const overloaded = Object.entries(byDay)
    .map(([d, ts]) => ({ d, mins: sum(ts.map(est)), cap: capacityForDay(d), ts }))
    .filter((x) => x.cap > 0 ? x.mins > x.cap * 1.15 : x.mins > 0)
    .sort((a, b) => b.mins - a.mins);
  if (overloaded.length) {
    const worst = overloaded[0];
    out.push(F({
      severity: worst.cap === 0 || worst.mins > worst.cap * 1.8 ? 'high' : 'med', category: 'estimate', code: 'overloaded-day',
      title: worst.cap === 0
        ? `${worst.ts.length} tasks land on ${fmtDate(worst.d)} — a non-working day`
        : `${fmtDate(worst.d)} holds ${fmtDur(worst.mins)} of work against a ${fmtDur(worst.cap)} day`,
      why: overloaded.length > 1
        ? `${overloaded.length} days are over capacity. Days like this do not compress — they overflow into the next day and push everything behind them, which is how a one-day slip becomes a one-week slip.`
        : 'A day this far over capacity will overflow, and the overflow lands on work that was already scheduled.',
      evidence: worst.ts.slice(0, 5).map((t) => ({ taskId: t.id, text: `${t.content} — ${fmtDur(est(t))}` })),
      fix: { kind: 'rebalance', label: 'Spread across nearby days', payload: { days: overloaded.map((x) => x.d) } },
    }));
  }

  /* ---- 11. No buffer before the deadline ---- */
  if (deadline && deadline >= today()) {
    const onOrAfter = active.filter((t) => t.due?.date && t.due.date >= addDays(deadline, -1));
    if (onOrAfter.length >= 2) {
      out.push(F({
        severity: 'med', category: 'risk', code: 'no-buffer',
        title: `${onOrAfter.length} tasks finish on or after the deadline itself`,
        why: `Nothing sits between the last piece of work and ${fmtDate(deadline)}. Any single delay becomes a missed deadline, and the tasks scheduled last are usually review and polish — the ones that reveal problems.`,
        evidence: onOrAfter.slice(0, 4).map((t) => ({ taskId: t.id, text: `${t.content} — ${fmtDate(t.due.date)}` })),
        fix: { kind: 'pullForward', label: 'Pull work 2 days earlier', payload: { taskIds: onOrAfter.map((t) => t.id), days: 2 } },
      }));
    }
  }

  /* ---- 12. Missing phases for the detected archetype ---- */
  const blob = active.map((t) => t.content + ' ' + (t.description || '')).join(' ').toLowerCase();
  const arch = detectArchetype(`${project?.name || ''} ${project?.goal || ''} ${blob.slice(0, 400)}`);
  const gaps = [];
  /* A phase is a task, so look only at titles — "signup, verify, profile"
     buried in a description is an endpoint list, not a verification step. */
  const titles = active.map((t) => t.content).join(' · ').toLowerCase();
  const has = (re) => re.test(titles);
  if (active.length >= 4) {
    if (['build', 'migrate', 'launch', 'design'].includes(arch) && !has(/\b(tests?|testing|qa|verif\w+|validat\w+|review\w*|proofread|sign ?off|acceptance|check that)\b/)) gaps.push({ what: 'verification', why: 'No task tests or reviews the result. Defects found after delivery cost several times more than the same defect found before it.' });
    if (arch === 'launch' && !has(/\b(roll ?back|revert|contingen\w+|fallback|kill switch|backup plan)\b/)) gaps.push({ what: 'a rollback plan', why: 'The plan assumes the launch goes well. Decide in advance who can call it off and how, while nobody is panicking.' });
    if (['build', 'launch', 'migrate', 'plan', 'design'].includes(arch) && !has(/\b(criteria|definition of done|success|metrics?|acceptance|goals?)\b/) && !project?.goal) gaps.push({ what: 'a definition of done', why: 'Nothing in the plan states what success looks like, so there is no way to know when to stop — or to tell afterwards whether it worked.' });
    if (['launch', 'migrate'].includes(arch) && !has(/\b(announc\w+|comms|communicat\w+|notify|tell |email|documentation|docs|changelog|release notes)\b/)) gaps.push({ what: 'communication', why: 'Nobody is told. Work that ships without an announcement often gets rebuilt by someone who did not know it existed.' });
    if (['event', 'launch'].includes(arch) && !has(/\b(dry run|rehears\w+|practice|dress|walk ?through|staging)\b/)) gaps.push({ what: 'a rehearsal', why: 'Failures in this kind of work are almost always logistical, and only a rehearsal surfaces them.' });
  }
  for (const g of gaps.slice(0, 3)) {
    out.push(F({
      severity: 'med', category: 'structure', code: 'missing-phase',
      title: `The plan has no step for ${g.what}`,
      why: g.why,
      fix: { kind: 'addTasks', label: `Add ${g.what} step`, payload: { projectId: project?.id, tasks: phaseTasks(g.what, project) } },
    }));
  }

  /* ---- 13. Deadline set, but the work isn't dated ---- */
  if (deadline) {
    const undated = leaves.filter((t) => !t.due?.date);
    if (undated.length && undated.length / leaves.length > 0.5) {
      out.push(F({
        severity: 'med', category: 'structure', code: 'undated-work',
        title: `The project has a deadline but ${undated.length} of ${leaves.length} tasks have no date`,
        why: 'A deadline on the container with none on the contents is a wish, not a schedule. Undated work has no moment at which it becomes late, so it stays invisible until the deadline is already gone.',
        evidence: undated.slice(0, 5).map((t) => ({ taskId: t.id, text: t.content })),
        fix: { kind: 'autoSchedule', label: 'Time-block the whole project', payload: { projectId: project?.id } },
      }));
    }
  }

  /* ---- 14. Priority inflation ---- */
  const p1 = active.filter((t) => t.priority === 1);
  if (active.length >= 6 && p1.length / active.length > 0.4) {
    out.push(F({
      severity: 'low', category: 'scope', code: 'priority-inflation',
      title: `${p1.length} of ${active.length} tasks are marked P1`,
      why: 'When most things are urgent, the marking stops carrying information and you fall back on whatever is loudest. Priority is a ranking, not a rating — it only works if most tasks are not at the top.',
      evidence: p1.slice(0, 5).map((t) => ({ taskId: t.id, text: t.content })),
      fix: { kind: 'demote', label: 'Keep the top 3, demote the rest', payload: { taskIds: p1.slice(3).map((t) => t.id) } },
    }));
  }

  /* ---- 15. Single point of failure ---- */
  for (const t of active) {
    const deps = dependents(t.id).filter((d) => tasks.includes(d));
    if (deps.length >= 3 && !t.due?.date) {
      out.push(F({
        severity: 'high', category: 'dependency', code: 'spof',
        title: `“${trim(t.content)}” blocks ${deps.length} tasks and has no date`,
        why: 'This is the highest-leverage item in the plan and the only one without a commitment attached. Everything downstream inherits its delay, so it should be the most scheduled task here, not the least.',
        evidence: deps.slice(0, 5).map((d) => ({ taskId: d.id, text: `blocks: ${d.content}` })),
        fix: { kind: 'setDue', label: 'Schedule it for tomorrow', payload: { taskId: t.id, date: addDays(today(), 1) } },
      }));
      break;
    }
  }

  /* ---- 16. Stale / repeatedly deferred ---- */
  const stale = active.filter((t) => Date.now() - t.createdAt > 21 * 864e5 && !t.due?.date && leaf(t));
  if (stale.length >= 3) {
    out.push(F({
      severity: 'low', category: 'scope', code: 'stale',
      title: `${stale.length} tasks have sat untouched for over three weeks`,
      why: 'Undated work that survives a month has usually been decided against without anyone saying so. Keeping it costs attention at every review. Either give it a date or delete it — the middle state is the expensive one.',
      evidence: stale.slice(0, 5).map((t) => ({ taskId: t.id, text: t.content })),
      fix: { kind: 'review', label: 'Review them now', payload: { taskIds: stale.map((t) => t.id) } },
    }));
  }

  /* ---- 17. Near-duplicate tasks ---- */
  const dups = findDuplicates(leaves);
  if (dups.length) {
    out.push(F({
      severity: 'low', category: 'structure', code: 'duplicates',
      title: `${dups.length} pair${dups.length > 1 ? 's' : ''} of near-identical tasks`,
      why: 'Duplicates double-count effort in the estimate and split the work so neither copy is ever finished. Merge them or make the difference explicit in the wording.',
      evidence: dups.slice(0, 4).map(([a, b]) => ({ taskId: a.id, text: `“${trim(a.content)}” ≈ “${trim(b.content)}”` })),
      fix: { kind: 'merge', label: dups.length > 1 ? 'Merge each pair' : 'Merge them', payload: { pairs: dups.map(([a, b]) => [a.id, b.id]) } },
    }));
  }

  /* ---- 18. Work scheduled on non-working days ---- */
  const offDay = active.filter((t) => t.due?.date && t.due.date >= today() && !state.settings.workDays.includes(parseYmd(t.due.date).getDay()));
  if (offDay.length >= 3) {
    out.push(F({
      severity: 'low', category: 'risk', code: 'offday',
      title: `${offDay.length} tasks fall on days you don't work`,
      why: 'Your working days are set to exclude these dates. Either the schedule quietly assumes weekend work, or these dates need moving — both are worth deciding on purpose.',
      evidence: offDay.slice(0, 4).map((t) => ({ taskId: t.id, text: `${t.content} — ${fmtDate(t.due.date)}` })),
      fix: { kind: 'rebalance', label: 'Move to working days', payload: { days: uniq(offDay.map((t) => t.due.date)) } },
    }));
  }

  return out;
}

/* ================================================================
   B. REASONING PASS — informal fallacies & cognitive biases
   ================================================================ */
const FALLACIES = [
  { code: 'sunk-cost', name: 'Sunk cost fallacy', sev: 'high',
    re: /\b(?:already (?:spent|invested|put|sunk)|too far (?:in|along)|can'?t (?:waste|throw away)|we'?ve invested|after all (?:this|the) work|would be a waste)\b/i,
    why: 'Effort already spent is gone whichever way you decide. It is evidence about the past, not about whether continuing is the best use of the next month. Ask instead: if this were offered today, at today\'s remaining cost, would you start it?' },
  { code: 'false-dilemma', name: 'False dilemma', sev: 'med',
    re: /\b(?:either\s+\w[\w\s]{0,40}\s+or\b|only two (?:options|choices)|it'?s (?:this|that) or|if we don'?t\s+\w[\w\s]{0,30},?\s*(?:we|then)\b|no (?:other )?(?:choice|alternative))\b/i,
    why: 'The plan presents two options as exhaustive. Almost always there is a third: a smaller version, a delay, a partial rollout, or doing nothing and revisiting. Naming the missing option is usually enough to break the bind.' },
  { code: 'hasty-generalization', name: 'Hasty generalisation', sev: 'med',
    re: /\b(?:users (?:all|always|never)|everyone (?:wants|hates|needs|says)|no ?one (?:wants|uses|likes)|customers always|people never|all (?:our )?(?:users|customers) )\b/i,
    why: 'A universal claim about users is being carried by a small or unstated sample. It is the kind of premise that survives unexamined into a roadmap. Attach the actual number of people it came from, and the claim either firms up or dissolves.' },
  { code: 'appeal-authority', name: 'Appeal to authority', sev: 'low',
    re: /\b(?:because (?:the )?(?:ceo|cto|boss|manager|client|founder|vp)\s+(?:said|wants|asked)|per (?:the )?(?:ceo|leadership|management)|industry (?:standard|best practice) says|experts? (?:say|agree))\b/i,
    why: 'Who asked for something is a fact about priority, not about whether it will work. Both matter, but they are different questions and the plan is currently answering only one of them.' },
  { code: 'post-hoc', name: 'Post hoc / false cause', sev: 'med',
    re: /\b(?:since we (?:launched|shipped|added|changed)[\w\s,]{0,50}(?:sales|revenue|users|engagement|traffic|churn)|(?:caused|drove|led to) (?:the )?(?:increase|decrease|drop|spike|growth)|because we (?:added|removed|changed)[\w\s]{0,30}(?:it|they|we) (?:grew|dropped|improved))\b/i,
    why: 'A sequence is being read as a cause. Something else changed in the same window — season, a campaign, a competitor, or simple regression to the mean. Without a control or a holdout, the causal claim is not yet supported.' },
  { code: 'bandwagon', name: 'Bandwagon', sev: 'low',
    re: /\b(?:everyone is (?:doing|using|moving)|all (?:our )?competitors|industry is moving|the standard now is|everybody uses)\b/i,
    why: 'Adoption elsewhere is weak evidence for fit here — their constraints are not yours, and you cannot see the ones who tried it and stopped. Worth doing anyway, sometimes; just not for this reason alone.' },
  { code: 'circular', name: 'Circular reasoning', sev: 'med',
    re: /\b(?:because it'?s (?:important|critical|a priority|necessary|needed)|it'?s (?:critical|essential) because|we need (?:it|this) because we need|obviously (?:we|it) (?:need|should|must))\b/i,
    why: 'The justification restates the conclusion. "It matters because it is important" gives a reviewer nothing to push against, which means the reason has never actually been tested. State the consequence of not doing it instead.' },
  { code: 'slippery-slope', name: 'Slippery slope', sev: 'low',
    re: /\b(?:will (?:inevitably )?lead to|opens the (?:floodgates|door to)|before (?:you|we) know it|ends? up with everything|spiral)\b/i,
    why: 'A chain of consequences is asserted without a mechanism for each link. Some chains are real; this one has not shown its steps, so it cannot be argued with or planned around.' },
  { code: 'overconfidence', name: 'Overconfidence / absolutes', sev: 'med',
    re: /\b(?:definitely|guaranteed|certainly will|no risk|zero risk|100%|nothing (?:can|will) go wrong|straightforward|trivial|no ?brainer|can'?t fail|foolproof)\b/i,
    why: 'Absolute language is doing the work that a risk assessment should be doing. The plan has no failure branch, which usually means the failure modes have not been listed rather than that they do not exist.' },
  { code: 'just-fallacy', name: 'The “just” fallacy', sev: 'med',
    re: /\b(?:we (?:just|simply|only) need to|just (?:add|change|swap|hook up|plug in|wire)|simply (?:add|update|change)|it'?s (?:just|only) a (?:matter of|question of|small)|quick(?:ly)? (?:add|change|fix|swap))\b/i,
    why: '"Just" is the most reliable marker of an unexamined estimate — it signals that the speaker has pictured the happy path and nothing else. The word almost never survives contact with the integration, the migration, or the review.' },
  { code: 'unfalsifiable', name: 'Unfalsifiable goal', sev: 'med',
    re: /\b(?:improve (?:quality|engagement|experience|performance|things)|make it better|increase (?:satisfaction|quality)|be more (?:efficient|productive|innovative)|world.class|best.in.class|delight users)\b/i,
    why: 'This goal cannot come out false, which means it also cannot come out true. Attach a number and a date — even a rough one — or the project has no condition under which it is finished.' },
  { code: 'scope-creep', name: 'Scope creep marker', sev: 'med',
    re: /\b(?:and also|while we'?re (?:at it|in there)|might as well|why not also|it would be (?:nice|good) to also|as a bonus|throw in)\b/i,
    why: 'An addition is being attached to work already underway, where it escapes the scrutiny a new request would get. Each of these is individually cheap and collectively how deadlines are lost. Log it separately and let it compete on its own merits.' },
  { code: 'anchoring', name: 'Anchoring on a single estimate', sev: 'low',
    re: /\b(?:should (?:only )?take (?:about )?(?:a|an|one|two|\d+)\s*(?:hour|day|week|month)|about (?:a|an|\d+)\s*(?:day|week)s? of work|roughly (?:a|\d+) (?:day|week))\b/i,
    why: 'A single point estimate with no range invites everyone to plan against the optimistic number. A range — best case, likely, bad case — costs nothing extra and makes the uncertainty negotiable.' },
  { code: 'survivorship', name: 'Survivorship bias', sev: 'low',
    re: /\b(?:successful (?:companies|people|teams) (?:do|all)|the best (?:teams|companies) (?:do|use)|top performers (?:do|always))\b/i,
    why: 'You can see the ones the strategy worked for; the ones it sank are not around to be counted. Without the failure base rate, the pattern is not yet evidence.' },
  { code: 'assumption-as-fact', name: 'Assumption stated as fact', sev: 'low',
    re: /\b(?:obviously|clearly|of course|needless to say|everyone knows|it goes without saying|as we all know)\b/i,
    why: 'These words mark the places where a premise is being waved through without support. They are also where plans most often turn out to be wrong, precisely because nobody felt entitled to question them.' },
  { code: 'appeal-novelty', name: 'Appeal to novelty', sev: 'low',
    re: /\b(?:because it'?s (?:new|modern|the latest)|cutting.edge|state.of.the.art|the future of|next.gen(?:eration)?)\b/i,
    why: 'Newness is being used as the argument. New technology carries unknown failure modes and thin documentation — real costs that need to be set against the benefit rather than assumed away.' },
  { code: 'correlation-causation', name: 'Correlation treated as causation', sev: 'med',
    re: /\b(?:correlate[sd]? with|linked to|associated with)\b[\w\s,]{0,40}\b(?:so|therefore|which means|so we should)\b/i,
    why: 'A correlation is carrying a causal conclusion. If the direction runs the other way, or a third factor drives both, the intervention built on top of it does nothing.' },
  { code: 'moving-goalposts', name: 'Moving goalposts', sev: 'low',
    re: /\b(?:once (?:we|that)[\w\s]{0,30}then we(?:'ll| will)|after (?:that|this) we can finally|when [\w\s]{0,25} is done,? then)\b/i,
    why: 'The finish line moves forward each time it is approached. If the condition for "done" has been restated more than once, the real blocker is probably a decision nobody has made rather than the work itself.' },
];

export function reasoningPass(texts) {
  const out = [];
  const seen = new Set();
  for (const f of FALLACIES) {
    const hits = [];
    for (const { text, taskId, projectId, source } of texts) {
      if (!text) continue;
      const m = String(text).match(f.re);
      if (m) hits.push({ taskId, projectId, text: highlight(text, m[0]), source, phrase: m[0] });
    }
    if (!hits.length || seen.has(f.code)) continue;
    seen.add(f.code);
    out.push(F({
      severity: f.sev, category: 'reasoning', code: f.code,
      title: f.name,
      why: f.why,
      detail: `Triggered by: “${hits[0].phrase.trim()}”`,
      evidence: hits.slice(0, 4),
      // the wording is the user's to change, so the fix is to open it where it can be reworded
      fix: hits[0].taskId ? { kind: 'openTask', label: 'Reword the task', payload: { taskId: hits[0].taskId } }
        : hits[0].projectId ? { kind: 'editProject', label: hits[0].source === 'project name' ? 'Rename the project' : 'Reword the goal', payload: { projectId: hits[0].projectId } }
        : null,
    }));
  }
  return out;
}
const highlight = (text, phrase) => {
  const i = text.toLowerCase().indexOf(phrase.toLowerCase());
  const from = Math.max(0, i - 45), to = Math.min(text.length, i + phrase.length + 45);
  return (from ? '…' : '') + text.slice(from, to).trim() + (to < text.length ? '…' : '');
};

/* ================================================================
   Orchestration
   ================================================================ */
/**
 * @param {{project?:object, tasks?:array}} scope
 * @returns {Promise<{findings:array, score:number, summary:string, source:string}>}
 */
export async function critique(scope = {}) {
  seq = 0;
  const project = scope.project || null;
  const tasks = scope.tasks || (project ? projectFamilyTasks(project.id) : state.tasks.filter((t) => !t.completed));

  const structural = structuralPass(tasks, { project });
  const texts = [
    ...(project?.goal ? [{ text: project.goal, source: 'project goal', projectId: project.id }] : []),
    ...(project?.name ? [{ text: project.name, source: 'project name', projectId: project.id }] : []),
    ...tasks.flatMap((t) => [
      { text: t.content, taskId: t.id, source: 'task' },
      ...(t.description ? [{ text: t.description, taskId: t.id, source: 'description' }] : []),
      ...(t.comments || []).map((c) => ({ text: c.text, taskId: t.id, source: 'comment' })),
    ]),
  ];
  const reasoning = reasoningPass(texts);

  let findings = [...structural, ...reasoning];

  if (llmReady()) {
    try {
      const extra = await critiqueViaLLM(project, tasks, findings);
      findings = dedupe([...findings, ...extra]);
    } catch (e) { console.warn('LLM critique failed', e); }
  }

  const rank = { high: 0, med: 1, low: 2 };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
  const score = healthScore(findings, tasks);
  return { findings, score, summary: summarize(findings, score, tasks, project), source: provider() || 'local' };
}

/**
 * 0-100, saturating rather than linear: the tenth problem should not cost
 * as much as the first, or every messy plan collapses to the same number.
 */
export function healthScore(findings, tasks) {
  if (!tasks.length) return 100;
  const penalty = sum(findings.map((f) => ({ high: 22, med: 9, low: 3.5 }[f.severity] ?? 6)));
  const base = 100 / (1 + penalty / 60);
  const dated = tasks.filter((t) => t.due?.date).length / tasks.length;
  const estd = tasks.filter((t) => t.duration).length / tasks.length;
  const coverage = 0.88 + 0.12 * ((dated + estd) / 2);       // small credit for a plan that is at least specified
  return Math.max(3, Math.min(100, Math.round(base * coverage)));
}

function summarize(findings, score, tasks, project) {
  const hi = findings.filter((f) => f.severity === 'high').length;
  const me = findings.filter((f) => f.severity === 'med').length;
  const name = project ? `**${project.name}**` : 'this plan';
  if (!findings.length) return `${cap(name)} looks structurally sound — ${tasks.length} open tasks, no capacity conflicts, no dependency problems, and nothing in the wording that suggests an untested assumption.`;
  const parts = [];
  const topics = uniq(findings.filter((f) => f.severity === 'high').map((f) => CODE_NAMES[f.code] || f.code.replace(/-/g, ' '))).slice(0, 2);
  if (hi) parts.push(`**${hi} issue${hi > 1 ? 's' : ''} that will bite**${topics.length ? ` — ${topics.join(' and ')}` : ''}`);
  if (me) parts.push(`${me} worth fixing this week`);
  const reasoning = findings.filter((f) => f.category === 'reasoning');
  const tail = reasoning.length ? ` The wording also shows ${reasoning.length} reasoning pattern${reasoning.length > 1 ? 's' : ''} worth a second look — ${reasoning.slice(0, 2).map((f) => f.title.toLowerCase()).join(', ')}.` : '';
  return `${cap(name)} scores **${score}/100**. ${parts.join(', ')}.${tail}`;
}
const CODE_NAMES = {
  'planning-fallacy': 'more work than time', 'big-rock': 'tasks too large to start',
  'cycle': 'a circular dependency', 'deadline-inversion': 'dates that contradict their dependencies',
  'ghost-blocker': 'commitments resting on unscheduled work', 'critical-path': 'a critical path that does not fit',
  'overloaded-day': 'days over capacity', 'spof': 'an unscheduled bottleneck', 'no-buffer': 'no buffer before the deadline',
  'undated-work': 'undated work under a deadline', 'missing-phase': 'a missing phase',
  'vague-task': 'tasks that are not next actions', 'unbounded-scope': 'work with no stopping condition',
  claude: 'a judgement call worth reading',
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const trim = (s, n = 46) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

function dedupe(list) {
  const seen = new Set(); const out = [];
  for (const f of list) { const k = f.code + '|' + (f.evidence?.[0]?.taskId || f.title); if (seen.has(k)) continue; seen.add(k); out.push(f); }
  return out;
}

/** Longest chain of dependent tasks, weighted by estimate. */
export function criticalPath(tasks, est) {
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const memo = {};
  const walk = (t) => {
    if (memo[t.id]) return memo[t.id];
    memo[t.id] = { minutes: est(t), chain: [t] };            // guard against cycles
    let best = { minutes: 0, chain: [] };
    for (const d of t.dependsOn || []) {
      const dep = byId[d]; if (!dep) continue;
      const r = walk(dep);
      if (r.minutes > best.minutes) best = r;
    }
    memo[t.id] = { minutes: best.minutes + est(t), chain: [...best.chain, t] };
    return memo[t.id];
  };
  let best = { minutes: 0, chain: [] };
  for (const t of tasks) { const r = walk(t); if (r.minutes > best.minutes) best = r; }
  return best;
}

function findDuplicates(tasks) {
  const out = [];
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter((w) => w.length > 2);
  for (let i = 0; i < tasks.length; i++) for (let j = i + 1; j < tasks.length; j++) {
    const a = new Set(norm(tasks[i].content)), b = new Set(norm(tasks[j].content));
    if (a.size < 2 || b.size < 2) continue;
    const inter = [...a].filter((w) => b.has(w)).length;
    if (inter / Math.min(a.size, b.size) >= 0.8) out.push([tasks[i], tasks[j]]);
  }
  return out;
}

function phaseTasks(what, project) {
  const n = project?.name || 'the project';
  return ({
    'verification': [{ content: `Test and review ${n} against its acceptance criteria`, duration: 90, energy: 'deep' }],
    'a rollback plan': [{ content: `Write the rollback plan for ${n} — trigger, owner, steps`, duration: 45, energy: 'deep' }],
    'a definition of done': [{ content: `Write the definition of done for ${n}`, duration: 30, energy: 'deep' }],
    'communication': [{ content: `Announce ${n} and update the docs`, duration: 45, energy: 'social' }],
    'a rehearsal': [{ content: `Run a full dry run of ${n}`, duration: 90, energy: 'deep' }],
  })[what] || [{ content: `Add ${what} for ${n}`, duration: 45, energy: 'deep' }];
}

/* ---------------------- LLM augmentation ---------------------- */
async function critiqueViaLLM(project, tasks, already) {
  const res = await askJSON({
    system: `You are a sceptical project reviewer. You find flaws in plans: unstated assumptions, missing steps, optimistic estimates, dependency problems, and informal fallacies or cognitive biases in how the plan is argued. You are specific and you cite the exact task or phrase. You never pad with generic advice, and you never repeat a finding that has already been made.`,
    prompt: [
      project ? `Project: ${project.name}${project.goal ? `\nStated goal: ${project.goal}` : ''}${project.deadline ? `\nDeadline: ${project.deadline}` : ''}` : 'A set of tasks with no parent project.',
      `Today is ${today()}.`,
      `Working days: ${state.settings.workDays.join(',')} · about ${Math.round(state.settings.dailyCapMin / 60)}h/day of real capacity.`,
      '',
      'Tasks (id | title | attributes):',
      serializeTasks(tasks),
      '',
      already.length ? `Findings already reported — do NOT repeat these:\n${already.map((f) => '- ' + f.title).join('\n')}` : '',
      '',
      'Report up to 5 further flaws that a careful reviewer would raise and the list above misses. Judgement about domain reality is welcome: a step that is missing because of how this kind of work actually goes, an ordering that will not survive contact, an assumption the plan depends on but never states.',
      'For each finding, add "fix" when a concrete change to the task list would resolve it: a button label of a few words saying what it does ("Add a testing step", "Move the launch to Friday") and the actions that do it. Only add, update or complete tasks, using the ids above; never delete. Leave "fix" out when only the user can judge it.',
    ].filter(Boolean).join('\n'),
    schemaHint: '{"findings":[{"title":string,"why":string,"severity":"high"|"med"|"low","category":"structure"|"estimate"|"dependency"|"scope"|"reasoning"|"risk","taskIds":string[],'
      + '"fix"?:{"label":string,"actions":[{"type":"add","content":string,"due"?:"YYYY-MM-DD","duration"?:minutes,"priority"?:1|2|3|4,"parentId"?:string}'
      + '|{"type":"update","id":string,"content"?:string,"due"?:"YYYY-MM-DD"|null,"duration"?:minutes,"priority"?:1|2|3|4}|{"type":"complete","id":string}]}}]}',
    maxTokens: 3200, temperature: 0.5,
  });
  return (res.findings || []).map((f) => F({
    severity: ['high', 'med', 'low'].includes(f.severity) ? f.severity : 'med',
    category: f.category || 'structure', code: provider() || 'llm',
    title: String(f.title || '').slice(0, 160), why: String(f.why || ''),
    evidence: (f.taskIds || []).map((id) => getTask(id)).filter(Boolean).slice(0, 4).map((t) => ({ taskId: t.id, text: t.content })),
    fromLLM: true,
    fix: llmFix(f, project),
  }));
}

/** The reviewer's suggested fix, held to what Ask may do (no deletions) and checked against real ids. */
function llmFix(f, project) {
  const actions = sanitizeActions(f.fix?.actions).filter((a) => a.type !== 'delete');
  if (actions.length) {
    const label = typeof f.fix.label === 'string' && f.fix.label.trim() ? f.fix.label.trim().slice(0, 40) : 'Apply the fix';
    return { kind: 'actions', label, payload: { actions, projectName: project?.name } };
  }
  return (f.taskIds || []).length === 1 && getTask(f.taskIds[0]) ? { kind: 'openTask', label: 'Open the task', payload: { taskId: f.taskIds[0] } } : null;
}

export { FALLACIES };
