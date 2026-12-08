import { assertAction } from './aws.js';
export const demoScopes = [
  { id: 'personal-east', label: 'Personal · Virginia', profile: 'personal', region: 'us-east-1' },
  { id: 'lab-west', label: 'Lab · Oregon', profile: 'lab', region: 'us-west-2' }
];
const names = ['dev-api', 'postgres-dev', 'build-runner', 'sandbox', 'staging-web', 'production-api', 'playground'];
export class Demo {
  constructor(count = 7, now = Date.now) { this.count = count; this.now = now; this.reset(); }
  reset() {
    this.items = Array.from({ length: this.count }, (_, n) => ({
      scopeId: n % 3 === 2 ? 'lab-west' : 'personal-east',
      id: `i-${(n + 1).toString(16).padStart(17, '0')}`,
      name: names[n % names.length] + (n >= names.length ? `-${Math.floor(n / names.length) + 1}` : ''),
      state: [0, 1, 4, 5].includes(n % 7) ? 'running' : 'stopped',
      type: ['t3.small', 't4g.medium', 'c7g.large'][n % 3], az: n % 3 === 2 ? 'us-west-2b' : 'us-east-1a',
      privateIp: `10.0.1.${n + 10}`, publicIp: n % 7 === 0 ? '203.0.113.24' : '',
      launchedAt: new Date(this.now() - (n + 1) * 7 * 3600000).toISOString(),
      rootDevice: 'ebs', lifecycle: 'on-demand', protected: n % 7 === 5, managed: false,
      tags: { Owner: 'you', Environment: n % 7 === 5 ? 'production' : 'development' },
      checks: { instance: n % 7 === 4 ? 'impaired' : 'ok', system: 'ok' },
      events: n % 7 === 4 ? [{ code: 'system-maintenance', description: 'Scheduled maintenance · simulated example', at: new Date(this.now() + 86400000).toISOString() }] : []
    }));
  }
  async read(scope) {
    for (const i of this.items) if (i.transitionAt && i.transitionAt <= this.now()) {
      i.state = i.state === 'pending' ? 'running' : 'stopped'; delete i.transitionAt;
      if (i.state === 'running') { i.launchedAt = new Date(this.now()).toISOString(); i.checks = { instance: 'ok', system: 'ok' }; }
    }
    return { account: '123456789012', arn: 'arn:aws:iam::123456789012:user/you-demo', warnings: [], instances: structuredClone(this.items.filter(i => i.scopeId === scope.id)) };
  }
  async action(scope, id, action) {
    await this.read(scope);
    const i = this.items.find(i => i.scopeId === scope.id && i.id === id);
    if (!i) throw new Error('Instance not found.');
    assertAction(i, action);
    i.state = action === 'start' ? 'pending' : 'stopping'; i.transitionAt = this.now() + 4000;
    return i.state;
  }
}
