import { execFileSync } from 'node:child_process';
import { loadConfig } from '../src/config.js';
const { awsBinary } = await loadConfig();
// Local configuration only; this does not authenticate or call AWS services.
try { process.stdout.write(execFileSync(awsBinary, ['configure', 'list-profiles'], { encoding: 'utf8', timeout: 5000 })); }
catch { console.error('Could not list profiles. Install AWS CLI v2 or configure awsBinary.'); process.exitCode = 1; }
