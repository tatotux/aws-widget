import { AwsCli } from './aws.js';
import { Demo, demoScopes } from './demo.js';

export class Monitor {
  constructor(config, provider) {
    this.config = config;
    this.provider = provider || (config.mode === 'demo' ? new Demo(config.demoCount) : new AwsCli(config.awsBinary));
    this.scopes = config.mode === 'demo' ? demoScopes : config.scopes;
    this.results = new Map(); this.activity = []; this.locks = new Set(); this.pending = new Map(); this.refreshTask = null;
  }
  log(kind, message, instance) {
    this.activity.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), kind, message, instance });
    this.activity = this.activity.slice(0, 50);
  }
  async refresh() {
    if (this.refreshTask) return this.refreshTask;
    this.refreshTask = this.refreshAll().finally(() => { this.refreshTask = null; });
    return this.refreshTask;
  }
  async refreshAll() {
    // At most 3 concurrent scopes, without firing a CLI process for each instance.
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(3, this.scopes.length) }, async () => {
      while (cursor < this.scopes.length) {
        const s = this.scopes[cursor++], old = this.results.get(s.id);
        try {
          const fresh = await this.provider.read(s);
          for (const i of fresh.instances) {
            const key = `${s.id}:${i.id}`, before = old?.instances.find(o => o.id === i.id);
            const pending = this.pending.get(key);
            if (pending) {
              if (i.state === pending.target || Date.now() > pending.until) this.pending.delete(key);
              else if (i.state === pending.previous) i.state = pending.state;
            }
            if (before && before.state !== i.state) this.log('state', `${i.name}: ${before.state} → ${i.state}`, key);
          }
          this.results.set(s.id, { ...fresh, lastSuccess: new Date().toISOString(), error: null });
        } catch (e) {
          this.results.set(s.id, { ...(old || { instances: [], warnings: [], lastSuccess: null }), error: e.message });
        }
      }
    }));
    return this.snapshot();
  }
  snapshot() {
    const scopes = this.scopes.map(s => ({ id: s.id, label: s.label, profile: s.profile, region: s.region, ...(this.results.get(s.id) || { instances: [], warnings: [], error: null, lastSuccess: null }) }));
    const instances = scopes.flatMap(s => s.instances);
    const errors = scopes.filter(s => s.error || !s.lastSuccess).length;
    const alerts = instances.filter(i => i.state === 'running' && (i.checks.instance === 'impaired' || i.checks.system === 'impaired') || i.events.length).length;
    return { mode: this.config.mode, readOnly: this.config.mode === 'live' && this.config.readOnly,
      pollSeconds: this.config.pollSeconds, refreshing: Boolean(this.refreshTask), scopes, activity: this.activity,
      summary: { total: instances.length, running: instances.filter(i => i.state === 'running').length, stopped: instances.filter(i => i.state === 'stopped').length, transitioning: instances.filter(i => ['pending', 'stopping', 'shutting-down'].includes(i.state)).length, alerts, errors },
      generatedAt: new Date().toISOString() };
  }
  async action(scopeId, id, action) {
    if (this.config.mode === 'live' && this.config.readOnly) throw new Error('Live mode is read-only. Enable controls in config.local.json.');
    if (!['start', 'stop'].includes(action) || !/^i-(?:[a-f0-9]{8}|[a-f0-9]{17})$/.test(id)) throw new Error('Invalid action or instance ID.');
    const scope = this.scopes.find(s => s.id === scopeId);
    if (!scope) throw new Error('Invalid connection.');
    const key = `${scopeId}:${id}`;
    if (this.locks.has(key) || this.pending.has(key)) throw new Error('An operation is already in progress.');
    const old = this.results.get(scopeId);
    if (!old || old.error) throw new Error('Refresh this connection before performing an action.');
    const i = old.instances.find(i => i.id === id);
    if (!i) throw new Error('Instance is outside the current inventory.');
    this.locks.add(key);
    try {
      const state = await this.provider.action(scope, id, action);
      this.pending.set(key, { previous: i.state, state, target: action === 'start' ? 'running' : 'stopped', until: Date.now() + 120000 });
      i.state = state;
      this.log('action', `${this.config.mode === 'demo' ? '[Demo] ' : ''}${action === 'start' ? 'Start' : 'Stop'} requested: ${i.name}`, key);
      return { accepted: true, state };
    } catch (e) { this.log('error', `${i.name}: ${e.message}`, key); throw e; }
    finally { this.locks.delete(key); }
  }
}
