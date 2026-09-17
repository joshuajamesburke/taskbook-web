/* ---------------------------------------------------------------
   decompose.js — turn a task or project into bite-sized steps.

   Local engine: archetype detection + step templates + size scaling.
   Every step is small enough to start in one sitting (default target
   25–90 min) and phrased as a concrete action.
   --------------------------------------------------------------- */
import { llmReady, provider, askJSON } from './llm.js';
import { state, getProject, childrenOf } from '../store.js';

/* ------------------------- archetype library ------------------------- */
/* w = relative effort weight; e = energy; each step is one sitting.     */
const ARCH = {
  write: {
    match: /\b(?:writ\w*|draft\w*|author\w*|compos\w*|blog|essay|article|report|memo|proposal|spec|copy|newsletter|post|documentation|docs|readme|script|summary|whitepaper|pitch deck|deck)\b/i,
    label: 'Writing',
    steps: [
      { t: 'Clarify the audience and the one thing {obj} must land', w: 0.7, e: 'deep', note: 'Write it in a single sentence before anything else.' },
      { t: 'Collect source material and notes for {obj}', w: 1.0, e: 'light' },
      { t: 'Outline {obj} — section headers only, no prose', w: 0.8, e: 'deep' },
      { t: 'Draft the middle sections of {obj}', w: 2.2, e: 'deep', note: 'Skip the intro; it is easiest to write last.' },
      { t: 'Draft the opening and closing of {obj}', w: 1.0, e: 'deep' },
      { t: 'Edit {obj} for structure and cut 15%', w: 1.0, e: 'deep' },
      { t: 'Proofread and format {obj}', w: 0.6, e: 'light' },
      { t: 'Send {obj} for review and log the feedback', w: 0.5, e: 'social', optional: true },
    ],
  },
  research: {
    match: /\b(?:research\w*|investigat\w*|explor\w*|evaluat\w*|compar\w*|analy[sz]\w*|benchmark\w*|survey\w*|look into|due diligence|study options|assess\w*|scope out|find out)\b/i,
    label: 'Research',
    steps: [
      { t: 'Write the specific question {obj} must answer', w: 0.5, e: 'deep', note: 'A research task without a question never ends.' },
      { t: 'Define what "good enough to decide" looks like for {obj}', w: 0.5, e: 'deep' },
      { t: 'Gather 5–8 sources on {obj}', w: 1.2, e: 'light' },
      { t: 'Read and take structured notes on {obj}', w: 2.0, e: 'deep' },
      { t: 'Build a comparison table of the options for {obj}', w: 1.0, e: 'deep' },
      { t: 'Write the recommendation and its trade-offs for {obj}', w: 1.0, e: 'deep' },
      { t: 'Share findings on {obj} and collect objections', w: 0.5, e: 'social', optional: true },
    ],
  },
  build: {
    match: /\b(?:build\w*|implement\w*|develop\w*|cod(?:e|ing)|program\w*|engineer\w*|creat\w* (?:an? )?(?:app|api|feature|tool|site|script)|integrat\w*|set up|configur\w*|automat\w*|wire up|hook up)\b/i,
    label: 'Build',
    steps: [
      { t: 'Write acceptance criteria for {obj} — how you know it is done', w: 0.6, e: 'deep' },
      { t: 'Sketch the design / data model for {obj}', w: 1.0, e: 'deep' },
      { t: 'Set up the scaffolding and dependencies for {obj}', w: 0.8, e: 'light' },
      { t: 'Build the smallest end-to-end slice of {obj} that works', w: 2.2, e: 'deep', note: 'Thin vertical slice first — proves the risky parts early.' },
      { t: 'Fill in the remaining functionality of {obj}', w: 2.0, e: 'deep' },
      { t: 'Handle errors and edge cases in {obj}', w: 1.0, e: 'deep' },
      { t: 'Write tests for {obj}', w: 1.0, e: 'deep' },
      { t: 'Self-review the diff and clean up {obj}', w: 0.6, e: 'light' },
      { t: 'Open a PR for {obj} and address review comments', w: 0.8, e: 'social', optional: true },
    ],
  },
  design: {
    match: /\b(?:design\w*|mock ?up|mock-up|wireframe\w*|prototyp\w*|brand\w*|logo|ui|ux|layout|style guide|figma|illustrat\w*|visual\w*|polish)\b/i,
    label: 'Design',
    steps: [
      { t: 'Write the brief for {obj}: user, job, constraints', w: 0.6, e: 'deep' },
      { t: 'Collect references and build a mood board for {obj}', w: 0.9, e: 'light' },
      { t: 'Sketch 3 rough directions for {obj}', w: 1.2, e: 'deep', note: 'Three, not one — the first idea is rarely the best.' },
      { t: 'Pick a direction for {obj} and build the low-fi version', w: 1.5, e: 'deep' },
      { t: 'Produce the high-fidelity version of {obj}', w: 2.2, e: 'deep' },
      { t: 'Check {obj} for accessibility, contrast and responsive states', w: 0.8, e: 'light' },
      { t: 'Get critique on {obj} and revise once', w: 1.0, e: 'social' },
      { t: 'Export assets and hand off {obj}', w: 0.5, e: 'light' },
    ],
  },
  launch: {
    match: /\b(?:launch\w*|releas\w*|roll ?out|go live|publish\w*|deploy\w*|ship it|announc\w*|campaign)\b/i,
    label: 'Launch',
    steps: [
      { t: 'Define launch success metrics for {obj}', w: 0.6, e: 'deep' },
      { t: 'Build the launch checklist for {obj} with owners and dates', w: 0.8, e: 'deep' },
      { t: 'Freeze scope and confirm everything for {obj} is complete', w: 0.6, e: 'light' },
      { t: 'Run a dry run / staging rehearsal of {obj}', w: 1.2, e: 'deep', note: 'Catches the failures that only appear under real conditions.' },
      { t: 'Write the rollback plan for {obj}', w: 0.6, e: 'deep', note: 'Assume something breaks. Decide now who calls it.' },
      { t: 'Prepare announcement and support material for {obj}', w: 1.0, e: 'light' },
      { t: 'Execute the launch of {obj}', w: 1.0, e: 'deep' },
      { t: 'Monitor {obj} for the first 48 hours and triage issues', w: 1.0, e: 'light' },
      { t: 'Run a retrospective on {obj}', w: 0.6, e: 'social', optional: true },
    ],
  },
  plan: {
    match: /\b(?:plan|plans|planning|organi[sz]\w*|coordinat\w*|roadmap|strateg\w*|prioriti[sz]\w*|schedul\w*|budget for|structur\w*)\b/i,
    label: 'Planning',
    steps: [
      { t: 'State the goal and the deadline for {obj} in one sentence', w: 0.5, e: 'deep' },
      { t: 'List every known constraint on {obj}: time, money, people', w: 0.6, e: 'deep' },
      { t: 'Brain-dump every task {obj} might need', w: 0.9, e: 'light' },
      { t: 'Group the {obj} tasks into phases and sequence them', w: 1.0, e: 'deep' },
      { t: 'Estimate each phase of {obj} and add 30% buffer', w: 0.8, e: 'deep', note: 'Estimates are consistently ~30% optimistic.' },
      { t: 'Identify the top 3 risks to {obj} and a mitigation for each', w: 0.8, e: 'deep' },
      { t: 'Assign owners and first actions for {obj}', w: 0.6, e: 'social' },
      { t: 'Book the checkpoint reviews for {obj}', w: 0.4, e: 'light' },
    ],
  },
  learn: {
    match: /\b(?:learn\w*|study\w*|studies|master\w*|practi[cs]\w*|course|tutorial|read (?:the )?book|certif\w*|exam|revis\w*|memori[sz]\w*|train for)\b/i,
    label: 'Learning',
    steps: [
      { t: 'Define what you will be able to *do* after {obj}', w: 0.5, e: 'deep', note: 'A capability, not a topic — that is what makes it testable.' },
      { t: 'Pick one primary resource for {obj} and ignore the rest', w: 0.5, e: 'light' },
      { t: 'Skim the whole of {obj} to build a mental map', w: 0.8, e: 'light' },
      { t: 'Work through the first third of {obj} with notes', w: 1.8, e: 'deep' },
      { t: 'Build something small using {obj} so far', w: 1.5, e: 'deep', note: 'Retrieval beats re-reading by a wide margin.' },
      { t: 'Work through the rest of {obj}', w: 2.0, e: 'deep' },
      { t: 'Self-test on {obj} and list what is still shaky', w: 0.8, e: 'deep' },
      { t: 'Teach or write up {obj} in your own words', w: 0.8, e: 'deep' },
    ],
  },
  fix: {
    match: /\b(?:fix\w*|debug\w*|resolv\w*|troubleshoot\w*|patch\w*|repair\w*|bug|bugs|broken|failing|regression|hotfix|incident)\b/i,
    label: 'Debugging',
    steps: [
      { t: 'Write exact reproduction steps for {obj}', w: 0.6, e: 'deep', note: 'An unreproducible bug cannot be verified as fixed.' },
      { t: 'Capture the failing state: logs, inputs, versions for {obj}', w: 0.6, e: 'light' },
      { t: 'Bisect to isolate where {obj} goes wrong', w: 1.5, e: 'deep' },
      { t: 'Form and test a hypothesis for the cause of {obj}', w: 1.2, e: 'deep' },
      { t: 'Write a failing test that captures {obj}', w: 0.8, e: 'deep' },
      { t: 'Apply the fix for {obj} and confirm the test passes', w: 1.0, e: 'deep' },
      { t: 'Check for the same pattern elsewhere in the codebase', w: 0.6, e: 'light' },
      { t: 'Note the root cause of {obj} for the record', w: 0.4, e: 'light', optional: true },
    ],
  },
  meeting: {
    match: /\b(?:meeting|meet |call|sync|1:1|one on one|standup|workshop|interview\w*|present\w*|pitch|demo|talk|webinar|conference call|catch ?up)\b/i,
    label: 'Meeting',
    steps: [
      { t: 'Write the decision {obj} must produce', w: 0.3, e: 'deep', note: 'A meeting without a decision is a status email.' },
      { t: 'Draft the agenda for {obj} with time boxes', w: 0.5, e: 'light' },
      { t: 'Send the agenda and pre-read for {obj} 24h ahead', w: 0.3, e: 'social' },
      { t: 'Prepare your material for {obj}', w: 1.2, e: 'deep' },
      { t: 'Run {obj}', w: 1.0, e: 'social' },
      { t: 'Write up decisions and owners from {obj} within 2 hours', w: 0.4, e: 'light' },
      { t: 'Create the follow-up tasks from {obj}', w: 0.3, e: 'light' },
    ],
  },
  event: {
    match: /\b(?:party|wedding|birthday|trip|travel|vacation|holiday|conference|move house|moving|relocat\w*|dinner|celebration|retreat|offsite)\b/i,
    label: 'Event',
    steps: [
      { t: 'Fix the date, headcount and budget for {obj}', w: 0.6, e: 'deep' },
      { t: 'Book the biggest constraint for {obj} first (venue / flights)', w: 1.0, e: 'light', note: 'Whatever is scarcest sets everything else.' },
      { t: 'Build the guest / participant list for {obj}', w: 0.6, e: 'light' },
      { t: 'Send invitations for {obj} and track RSVPs', w: 0.8, e: 'social' },
      { t: 'Arrange food, supplies and logistics for {obj}', w: 1.4, e: 'light' },
      { t: 'Build the run-of-show timeline for {obj}', w: 0.8, e: 'deep' },
      { t: 'Confirm every booking for {obj} one week out', w: 0.5, e: 'light' },
      { t: 'Pack / set up and run {obj}', w: 1.2, e: 'light' },
    ],
  },
  admin: {
    match: /\b(?:file|submit\w*|renew\w*|pay|taxes|tax|insurance|register|registration|application|apply for|visa|passport|licen[cs]e|contract|invoice|claim|paperwork|form)\b/i,
    label: 'Admin',
    steps: [
      { t: 'Find the exact requirements and deadline for {obj}', w: 0.5, e: 'light' },
      { t: 'Gather every document {obj} needs into one folder', w: 0.8, e: 'light' },
      { t: 'Fill in {obj}', w: 1.0, e: 'light' },
      { t: 'Check {obj} against the requirements line by line', w: 0.5, e: 'deep' },
      { t: 'Submit {obj} and save the confirmation', w: 0.4, e: 'light' },
      { t: 'Set a reminder to chase {obj} if there is no reply', w: 0.2, e: 'light' },
    ],
  },
  errand: {
    match: /\b(?:buy|order|purchas\w*|pick up|collect|grocer\w*|shop|return|book (?:a|an|the)|reserv\w*|call the|email the|schedule (?:a|an)|dentist|doctor|appointment|haircut|renew)\b/i,
    label: 'Errand',
    steps: [
      { t: 'Decide exactly what to get for {obj} and the budget', w: 0.4, e: 'light' },
      { t: 'Compare 2–3 options for {obj}', w: 0.6, e: 'light' },
      { t: 'Complete {obj}', w: 0.8, e: 'light' },
      { t: 'Confirm and file the receipt for {obj}', w: 0.2, e: 'light' },
    ],
  },
  hire: {
    match: /\b(?:hire|hiring|recruit\w*|candidate\w*|job description|headcount|staffing|onboard (?:the |a )?(?:new )?(?:hire|starter|employee))\b/i,
    label: 'Hiring',
    steps: [
      { t: 'Write the scorecard for {obj}: outcomes, not adjectives', w: 0.8, e: 'deep' },
      { t: 'Draft and publish the job description for {obj}', w: 0.8, e: 'deep' },
      { t: 'Build the sourcing list for {obj}', w: 1.0, e: 'light' },
      { t: 'Design the interview loop and questions for {obj}', w: 0.8, e: 'deep' },
      { t: 'Run screens and interviews for {obj}', w: 2.5, e: 'social' },
      { t: 'Do reference checks and debrief for {obj}', w: 0.8, e: 'social' },
      { t: 'Make the offer and plan onboarding for {obj}', w: 0.8, e: 'social' },
    ],
  },
  migrate: {
    match: /\b(?:migrat\w*|refactor\w*|upgrad\w*|consolidat\w*|rewrit\w*|moderni[sz]\w*|clean ?up|reorgani[sz]\w*|port (?:the|our|it))\b/i,
    label: 'Migration',
    steps: [
      { t: 'Inventory everything affected by {obj}', w: 1.0, e: 'light' },
      { t: 'Define the target state and the cut-over rule for {obj}', w: 0.8, e: 'deep' },
      { t: 'Add characterization tests before touching {obj}', w: 1.2, e: 'deep', note: 'Safety net first — otherwise you cannot tell what you broke.' },
      { t: 'Migrate one representative slice of {obj}', w: 1.5, e: 'deep' },
      { t: 'Migrate the remainder of {obj} in batches', w: 2.5, e: 'deep' },
      { t: 'Run both paths in parallel and compare for {obj}', w: 1.0, e: 'light', optional: true },
      { t: 'Remove the old path for {obj}', w: 0.8, e: 'deep' },
      { t: 'Update docs and tell affected people about {obj}', w: 0.5, e: 'social' },
    ],
  },
  test: {
    match: /\b(?:test\w*|qa|validat\w*|verif\w*|audit\w*|review\w*|inspect\w*|check over|proofread\w*)\b/i,
    label: 'Verification',
    steps: [
      { t: 'List what {obj} must prove and what counts as a pass', w: 0.6, e: 'deep' },
      { t: 'Build the test cases / checklist for {obj}', w: 1.0, e: 'deep' },
      { t: 'Run the happy paths for {obj}', w: 1.0, e: 'light' },
      { t: 'Probe the edge cases and failure modes of {obj}', w: 1.2, e: 'deep' },
      { t: 'Log every finding from {obj} with severity', w: 0.6, e: 'light' },
      { t: 'Fix or triage the findings from {obj}', w: 1.2, e: 'deep' },
      { t: 'Re-test and sign off {obj}', w: 0.5, e: 'light' },
    ],
  },
  health: {
    match: /\b(?:workout|exercise|running|jog\w*|gym|diet|meal prep|meditat\w*|sleep|habit|health|fitness)\b/i,
    label: 'Habit / health',
    steps: [
      { t: 'Define the minimum version of {obj} you would never skip', w: 0.4, e: 'light', note: 'Consistency comes from a floor you cannot fail.' },
      { t: 'Pick the fixed time and place for {obj}', w: 0.3, e: 'light' },
      { t: 'Remove the main friction blocking {obj}', w: 0.5, e: 'light' },
      { t: 'Do {obj} — first session', w: 1.0, e: 'light' },
      { t: 'Set up tracking for {obj}', w: 0.3, e: 'light' },
      { t: 'Review {obj} after two weeks and adjust', w: 0.4, e: 'light' },
    ],
  },
  finance: {
    match: /\b(?:budget\w*|invoic\w*|expens\w*|fundrais\w*|pricing|revenue|forecast\w*|accounting|payroll|financial)\b/i,
    label: 'Finance',
    steps: [
      { t: 'Pull the underlying numbers for {obj}', w: 1.0, e: 'light' },
      { t: 'Agree the assumptions behind {obj} and write them down', w: 0.8, e: 'deep', note: 'Undocumented assumptions are where finance models go wrong.' },
      { t: 'Build the model / sheet for {obj}', w: 1.8, e: 'deep' },
      { t: 'Sanity-check {obj} against last period', w: 0.6, e: 'deep' },
      { t: 'Run a downside scenario for {obj}', w: 0.6, e: 'deep' },
      { t: 'Present {obj} and capture decisions', w: 0.8, e: 'social' },
    ],
  },
};

const GENERIC = {
  label: 'General',
  steps: [
    { t: 'Define what "done" means for {obj}', w: 0.5, e: 'deep' },
    { t: 'Gather what you need to start {obj}', w: 0.7, e: 'light' },
    { t: 'Do the first concrete piece of {obj}', w: 1.5, e: 'deep', note: 'Starting is the expensive part — make this one specific.' },
    { t: 'Complete the main body of {obj}', w: 2.0, e: 'deep' },
    { t: 'Review {obj} against the definition of done', w: 0.6, e: 'deep' },
    { t: 'Wrap up and hand off / file {obj}', w: 0.5, e: 'light' },
  ],
};

/* --------------------------- helpers --------------------------- */
const LEAD_VERB = /^(?:please\s+)?(write|draft|author|compose|research|investigate|explore|evaluate|compare|analyze|analyse|build|implement|develop|create|make|design|launch|release|publish|deploy|plan|organize|organise|learn|study|master|fix|debug|resolve|prepare|finish|complete|start|begin|set up|setup|review|test|update|refactor|migrate|buy|order|book|call|email|send|schedule|file|submit|renew|pay|hire|run|do|get|find|check)\s+/i;
const STOPWORD_TAIL = /\s+(?:by|before|on|at|due|until|for)\s+(?:today|tomorrow|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d).*$/i;

export function extractObject(text) {
  let s = String(text || '').trim().replace(STOPWORD_TAIL, '').replace(/[.!]+$/, '');
  s = s.replace(/\s*[#@][\w-]+/g, '').replace(/\s*p[1-4]\b/i, '').trim();
  const m = s.match(LEAD_VERB);
  if (m) {
    let rest = s.slice(m[0].length).trim();
    if (rest.length > 2) return { obj: rest, verb: m[1].toLowerCase() };
  }
  return { obj: s, verb: null };
}

/* Nouns that identify the kind of work even when the verb doesn't
   ("Finish the onboarding API endpoints" has no build verb in it). */
const NOUN_HINTS = {
  build: /\b(api|apis|endpoint|endpoints|backend|front ?end|service|micro ?service|component|schema|database|db|feature|integration|pipeline|cli|sdk|webhook|queue|cache|auth|login|signup|checkout|dashboard)\b/i,
  write: /\b(report|blog|post|doc|docs|documentation|essay|memo|spec|copy|newsletter|article|deck|slides|readme|changelog|announcement|summary|proposal)\b/i,
  design: /\b(mockup|wireframe|ui|ux|figma|logo|brand|branding|layout|icon|icons|typography|palette|empty states?)\b/i,
  research: /\b(options|vendors?|competitors?|market|benchmark|comparison|feasibility|landscape|alternatives)\b/i,
  fix: /\b(bug|bugs|error|errors|crash|failure|failing|incident|regression|broken|outage|flaky)\b/i,
  meeting: /\b(standup|retro|retrospective|1:1|agenda|interview|demo|presentation|kick ?off|all ?hands)\b/i,
  test: /\b(qa|coverage|test suite|tests|smoke tests?|audit|acceptance)\b/i,
  launch: /\b(release|roll ?out|launch|beta|ga|go[- ]live|announcement)\b/i,
  admin: /\b(invoice|tax|taxes|insurance|form|licen[cs]e|contract|visa|passport|renewal|claim)\b/i,
  event: /\b(party|trip|wedding|conference|venue|catering|guest list|itinerary)\b/i,
  hire: /\b(candidates?|role|headcount|recruiter|scorecard|job description)\b/i,
  finance: /\b(budget|forecast|revenue|pricing|payroll|runway|margin|p&l)\b/i,
  learn: /\b(course|tutorial|book|certification|exam|syllabus|curriculum)\b/i,
  migrate: /\b(legacy|monolith|v1|v2|tech debt|deprecat)\b/i,
  health: /\b(workout|gym|steps|calories|sleep|meditation)\b/i,
  plan: /\b(roadmap|milestones?|timeline|strategy|okrs?|backlog)\b/i,
};

/**
 * Verb matches score highest and count more when they lead the sentence;
 * noun hints act as a weaker second signal so noun-phrase tasks still land
 * on a sensible template.
 */
export function detectArchetype(text) {
  const s = String(text || '');
  const scores = {};
  for (const [key, a] of Object.entries(ARCH)) {
    const m = s.match(a.match);
    if (!m) continue;
    const at = s.toLowerCase().indexOf(m[0].toLowerCase());
    scores[key] = (scores[key] || 0) + 10 - Math.min(6, at / 6) + (at === 0 ? 6 : 0);
  }
  for (const [key, re] of Object.entries(NOUN_HINTS)) {
    if (re.test(s)) scores[key] = (scores[key] || 0) + 5.5;
  }
  // "… with Dana" / "… with the team" means a conversation, whatever the verb
  if (/\bwith (?:the )?(?:team|[A-Z][a-z]+)\b/.test(s)) {
    scores.meeting = (scores.meeting || 0) + 12;
    // "review the doc with Dana" is a conversation, not a QA pass
    for (const k of ['test', 'write', 'research', 'plan']) if (scores[k]) scores[k] -= 5;
  }
  let best = null, bestScore = 0;
  for (const [k, v] of Object.entries(scores)) if (v > bestScore) { bestScore = v; best = k; }
  return bestScore >= 5 ? best : null;
}

/** Rough effort estimate in minutes when the user hasn't given one. */
export function estimateMinutes(text, archetype) {
  const s = String(text || '').toLowerCase();
  let base = { errand: 45, admin: 60, meeting: 90, health: 60, test: 180, fix: 150, learn: 480, research: 240, write: 240, design: 300, build: 480, migrate: 600, launch: 480, plan: 180, event: 600, hire: 900, finance: 240 }[archetype] ?? 150;
  if (/\b(quick|small|minor|tiny|brief|short)\b/.test(s)) base *= 0.45;
  if (/\b(full|complete|entire|comprehensive|whole|major|big|large|end.to.end)\b/.test(s)) base *= 1.9;
  if (/\b(v1|mvp|draft|rough|prototype|first pass)\b/.test(s)) base *= 0.7;
  if (s.split(/\s+/).length > 12) base *= 1.2;
  return Math.round(base / 15) * 15;
}

const round5 = (n) => Math.max(10, Math.round(n / 5) * 5);

/* --------------------------- main API --------------------------- */
/**
 * Break a task into steps.
 * @param {{content:string, description?:string, duration?:number, due?:object}} task
 * @param {{granularity?:'coarse'|'normal'|'fine', maxSteps?:number}} opts
 */
export async function decomposeTask(task, opts = {}) {
  if (llmReady()) {
    try { return await decomposeViaLLM(task, opts); }
    catch (e) { console.warn('LLM decompose failed, using local engine', e); }
  }
  return decomposeLocal(task, opts);
}

export function decomposeLocal(task, opts = {}) {
  const text = `${task.content} ${task.description || ''}`;
  const key = detectArchetype(text);
  const arch = key ? ARCH[key] : GENERIC;
  const { obj } = extractObject(task.content);
  const objPhrase = shortObj(obj);

  const total = task.duration || estimateMinutes(text, key);
  const gran = opts.granularity || (total > 600 ? 'coarse' : total < 120 ? 'fine' : 'normal');
  const targetStep = { fine: 30, normal: 55, coarse: 90 }[gran];

  let steps = arch.steps.filter((s) => !s.optional || total > 240);
  const maxSteps = opts.maxSteps || Math.max(3, Math.min(9, Math.round(total / targetStep)));
  if (steps.length > maxSteps) {
    // keep the highest-weight steps but always keep first and last
    const keep = new Set([0, steps.length - 1]);
    [...steps.keys()].sort((a, b) => steps[b].w - steps[a].w).forEach((i) => { if (keep.size < maxSteps) keep.add(i); });
    steps = steps.filter((_, i) => keep.has(i));
  }

  const wsum = steps.reduce((a, s) => a + s.w, 0);
  const subtasks = steps.map((s, i) => {
    let mins = round5((s.w / wsum) * total);
    if (mins > 120) mins = 120;                       // never propose a >2h atom
    return {
      content: s.t.replace(/\{obj\}/g, objPhrase),
      duration: mins,
      energy: s.e,
      note: s.note || null,
      order: i,
    };
  });

  return {
    archetype: key || 'general',
    archetypeLabel: arch.label,
    subtasks,
    totalMin: subtasks.reduce((a, s) => a + s.duration, 0),
    rationale: buildRationale(arch.label, subtasks.length, total, task, key),
    source: 'local',
  };
}

/**
 * Squeeze an extracted object down to something that reads naturally when
 * substituted into a step template. Long goal sentences get cut at the first
 * subordinating conjunction — "Rust" beats "comfortable enough with Rust to
 * build and ship a small CLI tool without constant reference to docs".
 */
function shortObj(obj) {
  let s = String(obj || '').trim().replace(/[.!?]+$/, '');
  if (s.length < 2) return 'this';
  // drop a leading predicate adjective: "comfortable enough with Rust" -> "Rust"
  s = s.replace(/^(?:\w+(?:ly)?\s+)?(?:comfortable|familiar|confident|fluent|good|better|able|ready|clear)\b[\w\s]*?\b(?:with|at|on|in|about)\s+/i, '');
  // cut at the first subordinating conjunction
  const cut = s.search(/\s+(?:to|without|so that|so|because|in order to|which|that|while|and then|by)\s+/i);
  if (cut > 0) { const head = s.slice(0, cut).trim(); if (head.split(/\s+/).length >= 2) s = head; }
  const words = s.split(/\s+/);
  return words.length > 7 ? words.slice(0, 7).join(' ') : s;
}

function buildRationale(label, n, total, task, key) {
  const hrs = (total / 60).toFixed(total >= 120 ? 0 : 1);
  const bits = [key
    ? `Read this as a **${label.toLowerCase()}** task and sized it at roughly **${hrs}h**, split into ${n} steps you can each start in one sitting.`
    : `Nothing in the wording pins this to a particular kind of work, so it uses the general scaffold — sized at roughly **${hrs}h** across ${n} steps. Naming the artefact in the title gets you a sharper breakdown.`];
  if (!task.duration) bits.push('The estimate is inferred from the wording — adjust it and re-run for a tighter split.');
  if (key === 'build') bits.push('The thin end-to-end slice comes before the rest deliberately: it surfaces integration risk while there is still time to react.');
  if (key === 'write') bits.push('The introduction is scheduled last because it is far easier to write once the body exists.');
  if (key === 'research') bits.push('The stopping condition is step one — open-ended research is the most common way this kind of task overruns.');
  if (key === 'plan') bits.push('A 30% buffer is built into the estimate step; plans without one slip by about that much on average.');
  return bits.join(' ');
}

/* --------------------------- projects --------------------------- */
/** Propose a phase/milestone structure for a whole project. */
export async function decomposeProject(project, opts = {}) {
  if (llmReady()) {
    try { return await decomposeProjectViaLLM(project, opts); }
    catch (e) { console.warn('LLM project decompose failed', e); }
  }
  const goal = project.goal || project.name;
  const key = detectArchetype(`${project.name} ${goal}`);
  const arch = key ? ARCH[key] : GENERIC;
  const { obj } = extractObject(goal);
  const fromGoal = shortObj(obj);
  const objPhrase = (goal.split(/\s+/).length > 10 || fromGoal === 'this')
    ? shortObj(project.name)     // long goals read badly inside a step; the name doesn't
    : fromGoal;

  /* The step templates are already written in phase order, so cut them into
     contiguous groups rather than guessing each step's phase from its wording —
     that kept putting "run a retrospective" in the middle of Execute. */
  const steps = arch.steps;
  const sections = chunkIntoPhases(steps).map(({ name, items }) => ({
    name,
    tasks: items.map((st) => ({
      content: st.t.replace(/\{obj\}/g, objPhrase),
      duration: round5(st.w * 60),
      energy: st.e,
      note: st.note || null,
    })),
  })).filter((sec) => sec.tasks.length);

  return {
    archetype: key || 'general', archetypeLabel: arch.label, sections,
    rationale: `Structured **${project.name}** as a ${sections.length}-phase ${arch.label.toLowerCase()} plan. Each phase gates the next, so a slip is visible at the phase boundary rather than at the deadline.`,
    source: 'local',
  };
}

/* --------------------------- LLM paths --------------------------- */
async function decomposeViaLLM(task, opts) {
  const proj = getProject(task.projectId);
  const existing = childrenOf(task.id).map((c) => c.content);
  const res = await askJSON({
    system: 'You are a rigorous project planner. You break work into concrete, startable steps. Every step begins with a verb, names a specific artefact, and can be finished in one sitting (15-120 minutes). You never produce vague steps like "work on X" or "finalize things".',
    prompt: [
      `Task: ${task.content}`,
      task.description ? `Details: ${task.description}` : '',
      proj ? `Project: ${proj.name}${proj.goal ? ' — ' + proj.goal : ''}` : '',
      task.duration ? `User's own estimate: ${task.duration} minutes total.` : '',
      task.due?.date ? `Due: ${task.due.date}` : '',
      existing.length ? `Already broken out (do not repeat): ${existing.join('; ')}` : '',
      `Granularity: ${opts.granularity || 'normal'}.`,
      'Break this into 4-9 steps. Order them so risk is retired early. Add a short "note" only where the ordering or approach is non-obvious.',
    ].filter(Boolean).join('\n'),
    schemaHint: '{"archetypeLabel":string,"rationale":string,"subtasks":[{"content":string,"duration":number,"energy":"deep"|"light"|"social","note":string|null}]}',
    maxTokens: 1600,
  });
  const subtasks = (res.subtasks || []).map((s, i) => ({
    content: String(s.content || '').trim(), duration: Math.max(10, Math.min(180, +s.duration || 45)),
    energy: ['deep', 'light', 'social'].includes(s.energy) ? s.energy : 'deep', note: s.note || null, order: i,
  })).filter((s) => s.content);
  if (!subtasks.length) throw new Error('empty result');
  return { archetype: 'llm', archetypeLabel: res.archetypeLabel || 'Plan', subtasks, totalMin: subtasks.reduce((a, s) => a + s.duration, 0), rationale: res.rationale || '', source: provider() };
}

async function decomposeProjectViaLLM(project, opts) {
  const tasks = state.tasks.filter((t) => t.projectId === project.id && !t.completed).map((t) => t.content);
  const res = await askJSON({
    system: 'You are a rigorous project planner who structures work into gated phases.',
    prompt: [
      `Project: ${project.name}`, project.goal ? `Goal: ${project.goal}` : '',
      project.deadline ? `Deadline: ${project.deadline}` : '',
      tasks.length ? `Existing tasks: ${tasks.join('; ')}` : 'No tasks yet.',
      'Produce 3-5 phases, each with 2-6 concrete tasks. Do not duplicate existing tasks.',
    ].filter(Boolean).join('\n'),
    schemaHint: '{"rationale":string,"sections":[{"name":string,"tasks":[{"content":string,"duration":number,"energy":"deep"|"light"|"social","note":string|null}]}]}',
    maxTokens: 2000,
  });
  return { archetype: 'llm', archetypeLabel: 'Plan', sections: res.sections || [], rationale: res.rationale || '', source: provider() };
}

/** Split an ordered template into named phases, weighted towards the middle. */
function chunkIntoPhases(steps) {
  const NAMES = ['Define', 'Prepare', 'Execute', 'Verify', 'Close'];
  const WEIGHTS = [1, 2, 4, 1, 1];   // the middle of a plan is where the work is
  const n = steps.length;
  if (n <= 2) return [{ name: 'Do', items: steps }];
  if (n <= 4) {
    const cut = Math.ceil(n / 2);
    return [{ name: 'Prepare', items: steps.slice(0, cut) }, { name: 'Execute', items: steps.slice(cut) }];
  }
  const total = WEIGHTS.reduce((a, b) => a + b, 0);
  const sizes = WEIGHTS.map((w) => Math.max(1, Math.round((w / total) * n)));
  // reconcile rounding against the real count by trimming/padding the middle
  let diff = n - sizes.reduce((a, b) => a + b, 0);
  while (diff > 0) { sizes[2]++; diff--; }
  while (diff < 0) { const i = sizes.indexOf(Math.max(...sizes)); if (sizes[i] <= 1) break; sizes[i]--; diff++; }
  const out = []; let i = 0;
  NAMES.forEach((name, k) => { out.push({ name, items: steps.slice(i, i + sizes[k]) }); i += sizes[k]; });
  if (i < n) out[out.length - 1].items.push(...steps.slice(i));
  return out.filter((x) => x.items.length);
}

export { ARCH };
