import { test } from 'node:test';
import assert from 'node:assert/strict';
import { get as httpGet } from 'node:http';
import { validateConfig } from '../src/config.js';
import { AwsCli, assertAction } from '../src/aws.js';
import { Demo, demoScopes } from '../src/demo.js';
import { Monitor } from '../src/monitor.js';
import { createServer } from '../src/server.js';

const scope = { id: 'mine', label: 'Mine', profile: 'personal', region: 'us-east-1', expectedAccountId: '123456789012', owner: { key: 'Owner', value: 'me' }, protectedTags: { Environment: ['production', 'prod'] } };
const raw = { InstanceId: 'i-00000000000000001', State: { Name: 'running' }, InstanceType: 't3.small', RootDeviceType: 'ebs', Tags: [{ Key: 'Name', Value: 'dev' }, { Key: 'Owner', Value: 'me' }] };

test('live config requires an explicit ownership scope; read-only and demo are defaults', () => {
  assert.equal(validateConfig().mode, 'demo'); assert.equal(validateConfig().readOnly, true);
  assert.throws(() => validateConfig({ mode: 'live' }), /connection/);
  assert.throws(() => validateConfig({ mode: 'live', scopes: [{ ...scope, owner: undefined }] }), /owner/);
  assert.throws(() => validateConfig({ scopes: [scope, scope] }), /unique/);
  assert.throws(() => validateConfig({ scopes: [{ ...scope, owner: { key: 'Owner', value: '*' } }] }), /wildcards/);
  assert.equal(validateConfig({ mode: 'live', scopes: [scope] }).readOnly, true);
});

test('demo transitions persist, settle, and enforce production protection without calling AWS', async () => {
  let time = Date.now(); const demo = new Demo(7, () => time);
  const stopped = (await demo.read(demoScopes[0])).instances.find(i => i.state === 'stopped' && !i.protected);
  assert.equal(await demo.action(demoScopes[0], stopped.id, 'start'), 'pending');
  await assert.rejects(() => demo.action(demoScopes[0], stopped.id, 'start'), /state/);
  time += 5000;
  assert.equal((await demo.read(demoScopes[0])).instances.find(i => i.id === stopped.id).state, 'running');
  const prodScope = demoScopes.find(s => demo.items.some(i => i.scopeId === s.id && i.protected));
  const prod = demo.items.find(i => i.protected);
  await assert.rejects(() => demo.action(prodScope, prod.id, 'stop'), /protected/);
});

test('AWS CLI sends literal arguments, exact Owner JSON filter, explicit profile/region, and no shell', async () => {
  const calls = [];
  const cli = new AwsCli('/path/to/aws', async (binary, args, options) => {
    calls.push({ binary, args, options });
    if (args[0] === 'sts') return { stdout: JSON.stringify({ Account: scope.expectedAccountId, Arn: 'test' }) };
    if (args[1] === 'describe-instances') return { stdout: JSON.stringify({ Reservations: [{ Instances: [raw] }] }) };
    return { stdout: JSON.stringify({ InstanceStatuses: [{ InstanceId: raw.InstanceId, InstanceStatus: { Status: 'ok' }, SystemStatus: { Status: 'impaired' }, Events: [{ Code: 'system-maintenance' }] }] }) };
  });
  const result = await cli.read({ ...scope, owner: { key: 'Owner', value: 'me,$(touch /tmp/never)' } });
  assert.equal(result.instances[0].checks.system, 'impaired');
  const describe = calls.find(c => c.args[1] === 'describe-instances');
  const filters = JSON.parse(describe.args[describe.args.indexOf('--filters') + 1]);
  assert.deepEqual(filters[1], { Name: 'tag:Owner', Values: ['me,$(touch /tmp/never)'] });
  assert.equal(describe.options.shell, false); assert.equal(describe.binary, '/path/to/aws');
  assert.equal(describe.args[describe.args.indexOf('--profile') + 1], 'personal');
  assert.equal(describe.args[describe.args.indexOf('--region') + 1], 'us-east-1');
  assert.equal(describe.args.includes('--no-paginate'), false);
});

test('status requests are scoped and batched to EC2 limit of 100', async () => {
  const batches = [];
  const cli = new AwsCli('aws', async (_, args) => {
    if (args[0] === 'sts') return { stdout: JSON.stringify({ Account: scope.expectedAccountId }) };
    if (args[1] === 'describe-instances') return { stdout: JSON.stringify({ Reservations: [{ Instances: Array.from({ length: 205 }, (_, n) => ({ ...raw, InstanceId: `i-${String(n).padStart(17, '0')}` })) }] }) };
    const start = args.indexOf('--instance-ids') + 1; const end = args.indexOf('--profile'); batches.push(args.slice(start, end));
    return { stdout: '{"InstanceStatuses":[]}' };
  });
  const data = await cli.read(scope);
  assert.equal(data.instances.length, 205); assert.deepEqual(batches.map(b => b.length), [100, 100, 5]);
});

test('health permission failure preserves inventory but shows warning and unknown health', async () => {
  const cli = new AwsCli('aws', async (_, args) => {
    if (args[0] === 'sts') return { stdout: JSON.stringify({ Account: scope.expectedAccountId }) };
    if (args[1] === 'describe-instances') return { stdout: JSON.stringify({ Reservations: [{ Instances: [raw] }] }) };
    throw { stderr: 'AccessDenied' };
  });
  const result = await cli.read(scope);
  assert.equal(result.instances.length, 1); assert.equal(result.instances[0].checks.instance, 'unknown'); assert.equal(result.warnings.length, 1);
});

test('every live write revalidates account and ownership; mismatches never execute writes', async () => {
  for (const failure of ['account', 'ownership', 'protected', 'state']) {
    const writes = [];
    const cli = new AwsCli('aws', async (_, args) => {
      if (args[0] === 'sts') return { stdout: JSON.stringify({ Account: failure === 'account' ? '999999999999' : scope.expectedAccountId }) };
      if (args[1] === 'describe-instances') return { stdout: JSON.stringify({ Reservations: [{ Instances: failure === 'ownership' ? [] : [{ ...raw, ...(failure === 'state' ? { State: { Name: 'stopping' } } : {}), Tags: [...raw.Tags, ...(failure === 'protected' ? [{ Key: 'Environment', Value: 'production' }] : [])] }] }] }) };
      writes.push(args); return { stdout: '{}' };
    });
    await assert.rejects(() => cli.action(scope, raw.InstanceId, 'stop'));
    assert.equal(writes.length, 0, failure);
  }
});

test('valid live write uses only the selected instance and returns AWS transition', async () => {
  const writes = [];
  const cli = new AwsCli('aws', async (_, args) => {
    if (args[0] === 'sts') return { stdout: JSON.stringify({ Account: scope.expectedAccountId }) };
    if (args[1] === 'describe-instances') return { stdout: JSON.stringify({ Reservations: [{ Instances: [raw] }] }) };
    writes.push(args); return { stdout: JSON.stringify({ StoppingInstances: [{ InstanceId: raw.InstanceId, CurrentState: { Name: 'stopping' } }] }) };
  });
  assert.equal(await cli.action(scope, raw.InstanceId, 'stop'), 'stopping');
  assert.equal(writes.length, 1); assert.deepEqual(writes[0].slice(0, 4), ['ec2', 'stop-instances', '--instance-ids', raw.InstanceId]);
});

test('action policy refuses Auto Scaling, spot, non-EBS, protected and transitional instances', () => {
  const instance = { state: 'running', rootDevice: 'ebs', lifecycle: 'on-demand', protected: false, managed: false };
  for (const patch of [{ managed: true }, { lifecycle: 'spot' }, { rootDevice: 'instance-store' }, { protected: true }, { state: 'stopping' }]) assert.throws(() => assertAction({ ...instance, ...patch }, 'stop'));
  assert.doesNotThrow(() => assertAction(instance, 'stop'));
});

test('monitor retains stale scope data on auth failure without preventing other scopes refreshing', async () => {
  let fail = false;
  const provider = { async read(s) { if (fail && s.id === 'one') throw new Error('Session expired'); return { instances: [{ id: 'i-00000000000000001', name: 'dev', state: 'running', checks: {}, events: [] }], warnings: [] }; } };
  const config = validateConfig({ mode: 'live', scopes: [{ ...scope, id: 'one' }, { ...scope, id: 'two' }] });
  const monitor = new Monitor(config, provider); await monitor.refresh(); fail = true; await monitor.refresh();
  const snap = monitor.snapshot(); assert.equal(snap.summary.total, 2); assert.equal(snap.summary.errors, 1);
  assert.ok(snap.scopes[0].lastSuccess); assert.equal(snap.scopes[1].error, null);
  await assert.rejects(() => monitor.action('one', raw.InstanceId, 'stop'), /read-only/);
});

test('monitor deduplicates concurrent refreshes and duplicate write requests', async () => {
  const demo = new Demo(7); const monitor = new Monitor(validateConfig(), demo);
  let reads = 0; const original = demo.read.bind(demo);
  demo.read = async s => { reads++; await new Promise(r => setTimeout(r, 5)); return original(s); };
  await Promise.all([monitor.refresh(), monitor.refresh(), monitor.refresh()]); assert.equal(reads, 2);
  const i = demo.items.find(i => i.state === 'running' && !i.protected);
  const results = await Promise.allSettled([monitor.action(i.scopeId, i.id, 'stop'), monitor.action(i.scopeId, i.id, 'stop')]);
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
});

test('HTTP integration: safe defaults, CSRF, origin and host defenses, actions and demo counts', async t => {
  const config = validateConfig(); const { server, monitor } = createServer(config);
  await monitor.refresh(); await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = path => fetch(base + path);
  const { token } = await (await get('/api/session')).json();
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nimbus-Token': token, ...headers }, body: JSON.stringify(body) });
  assert.equal((await (await get('/api/status')).json()).mode, 'demo');
  assert.equal((await post('/api/demo', { count: 40 }, { 'X-Nimbus-Token': 'bad' })).status, 403);
  assert.equal((await post('/api/demo', { count: 40 }, { Origin: 'https://evil.example' })).status, 403);
  // Node fetch rewrites Host; use raw HTTP to exercise DNS-rebinding protection.
  const hostileHostStatus = await new Promise((resolve, reject) => {
    httpGet(base + '/api/status', { headers: { Host: 'evil.example' } }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(hostileHostStatus, 403);
  assert.equal((await post('/api/demo', { count: 201 })).status, 400);
  assert.equal((await post('/api/demo', { count: 40 })).status, 200);
  assert.equal((await (await get('/api/status')).json()).summary.total, 40);
  const i = monitor.provider.items.find(i => i.state === 'running' && !i.protected);
  const body = { scopeId: i.scopeId, instanceId: i.id, action: 'stop' };
  assert.equal((await post('/api/action', body)).status, 400);
  assert.equal((await post('/api/action', { ...body, confirm: true })).status, 202);
  assert.equal((await post('/api/action', { ...body, confirm: true })).status, 400);
  assert.equal((await post('/api/demo', { count: 0 })).status, 200);
  assert.equal((await (await get('/api/status')).json()).summary.total, 0);
  assert.equal((await get('/../../package.json')).status, 404);
  assert.match((await get('/')).headers.get('content-security-policy'), /frame-ancestors/);
});
