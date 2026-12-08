import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
for (const dir of ['src', 'public', 'scripts', 'test']) {
  for (const file of await readdir(dir)) if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', resolve(dir, file)], { stdio: 'inherit' });
}
console.log('JavaScript syntax is valid.');
