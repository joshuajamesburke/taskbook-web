/* ---------------------------------------------------------------
   tests/coverage.mjs — run every test and measure how much of the code
   they reach. Run: npm run coverage  (or node tests/coverage.mjs)

   c8 collects V8's own coverage from Node, and the browser test adds the
   browser's (tests/integration/browser.mjs), so code that only ever runs
   in a page counts too. Every file under src/ and worker/ is in the
   totals, including the ones no test loads, at 0%.

   Writes testing/: results.xml (every test's result, JUnit), coverage/
   (the line-by-line report for src/; the Worker's source is never
   published, so its numbers are in the summary only) and index.html,
   the summary page served at taskbook.me/testing/.
   --------------------------------------------------------------- */
import { spawnSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const C8 = ['--yes', 'c8@10.1.3'];
const SCOPE = ['--temp-directory=.c8/raw', '--all', '--src=.', '--include=src/**/*.js', '--include=worker/**/*.js'];
const run = (args) => spawnSync('npx', args, { cwd: ROOT, stdio: 'inherit' }).status;

rmSync(resolve(ROOT, '.c8'), { recursive: true, force: true });
rmSync(resolve(ROOT, 'testing/coverage'), { recursive: true, force: true });
mkdirSync(resolve(ROOT, 'testing'), { recursive: true });

const failed = run([...C8, ...SCOPE, '--reporter=text', '--reporter=json-summary', '--report-dir=.c8/all',
  process.execPath, '--test', '--test-reporter=spec', '--test-reporter-destination=stdout',
  '--test-reporter=junit', '--test-reporter-destination=testing/results.xml',
  'tests/**/*.test.mjs', 'worker/push.test.mjs']);
run([...C8, 'report', ...SCOPE.filter((a) => !a.startsWith('--include=worker')), '--reporter=html', '--report-dir=testing/coverage']);
const built = spawnSync(process.execPath, ['tests/report.mjs'], { cwd: ROOT, stdio: 'inherit' }).status;
process.exit(failed || built);
