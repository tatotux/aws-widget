import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export function validateConfig(input = {}) {
  const c = { mode: 'demo', port: 3847, pollSeconds: 30, readOnly: true, awsBinary: 'aws', demoCount: 7, scopes: [], ...input };
  if (!['demo', 'live'].includes(c.mode)) throw new Error('mode must be demo or live.');
  if (!Number.isInteger(c.port) || c.port < 1024 || c.port > 65535) throw new Error('Invalid port (1024–65535).');
  if (!Number.isInteger(c.pollSeconds) || c.pollSeconds < 10 || c.pollSeconds > 3600) throw new Error('pollSeconds must be between 10 and 3600.');
  if (!Number.isInteger(c.demoCount) || c.demoCount < 0 || c.demoCount > 200) throw new Error('demoCount must be between 0 and 200.');
  if (typeof c.readOnly !== 'boolean' || typeof c.awsBinary !== 'string' || !c.awsBinary) throw new Error('Invalid readOnly or awsBinary.');
  if (!Array.isArray(c.scopes) || c.scopes.length > 20) throw new Error('A maximum of 20 connections is supported.');
  const ids = new Set();
  for (const s of c.scopes) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(s.id) || ids.has(s.id)) throw new Error('Each connection needs a unique, valid id.');
    ids.add(s.id);
    if (typeof s.label !== 'string' || !s.label.trim() || typeof s.profile !== 'string' || !/^[\w.@+-]{1,128}$/.test(s.profile)) throw new Error('Invalid label or AWS profile.');
    if (!/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(s.region)) throw new Error('Invalid AWS region.');
    if (s.expectedAccountId && !/^\d{12}$/.test(s.expectedAccountId)) throw new Error('expectedAccountId must contain 12 digits.');
    if (s.allowAllVisible !== true && !(s.owner && typeof s.owner.key === 'string' && s.owner.key.trim() && typeof s.owner.value === 'string' && s.owner.value.trim())) throw new Error('Set owner or allowAllVisible: true for each connection.');
    if (s.owner && /[*?]/.test(s.owner.value)) throw new Error('Owner must be an exact value without wildcards.');
    if (s.protectedTags && (typeof s.protectedTags !== 'object' || Object.values(s.protectedTags).some(v => !Array.isArray(v) || v.some(x => typeof x !== 'string')))) throw new Error('protectedTags must contain lists of values.');
  }
  if (c.mode === 'live' && !c.scopes.length) throw new Error('Live mode requires at least one AWS connection.');
  return c;
}

export async function loadConfig(path = process.env.NIMBUS_CONFIG || resolve('config.local.json')) {
  try { return validateConfig(JSON.parse(await readFile(path, 'utf8'))); }
  catch (e) { if (e.code === 'ENOENT' && !process.env.NIMBUS_CONFIG) return validateConfig(); throw e; }
}
