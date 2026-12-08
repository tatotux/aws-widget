import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);

export class AwsCli {
  constructor(binary = 'aws', runner = execute) { this.binary = binary; this.runner = runner; }
  async call(scope, service, operation, args = []) {
    try {
      const { stdout } = await this.runner(this.binary, [service, operation, ...args, '--profile', scope.profile, '--region', scope.region, '--output', 'json', '--no-cli-pager', '--no-cli-auto-prompt', '--cli-connect-timeout', '5', '--cli-read-timeout', '15'], {
        timeout: 45000, maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, AWS_PAGER: '', AWS_CLI_AUTO_PROMPT: 'off', AWS_RETRY_MODE: 'standard', AWS_MAX_ATTEMPTS: '2' },
        shell: false
      });
      return JSON.parse(stdout);
    } catch (e) {
      const raw = String(e.stderr || e.message);
      if (e.code === 'ENOENT') throw new Error('AWS CLI not found. Set awsBinary to its absolute path.');
      if (/sso|expired|token.*invalid/i.test(raw)) throw new Error(`Session expired. Run aws sso login --profile ${scope.profile}`);
      if (/UnauthorizedOperation|AccessDenied/i.test(raw)) throw new Error('AWS denied permission. Check the IAM policy for this profile.');
      if (/Unable to locate credentials|could not be found/i.test(raw)) throw new Error(`Configure credentials for profile ${scope.profile}.`);
      if (e.killed || /timeout|ETIMEDOUT|Could not connect/i.test(raw)) throw new Error('AWS timed out. Check your connection and try again.');
      // Do not return raw CLI diagnostics, which may include credential-process output.
      throw new Error('AWS request failed. Check the profile, region, and permissions with AWS CLI.');
    }
  }
  async identity(scope) {
    const identity = await this.call(scope, 'sts', 'get-caller-identity');
    if (scope.expectedAccountId && identity.Account !== scope.expectedAccountId) throw new Error('AWS account does not match expectedAccountId. Connection blocked.');
    return { account: identity.Account, arn: identity.Arn };
  }
  async instances(scope, id) {
    const filters = [{ Name: 'instance-state-name', Values: ['pending', 'running', 'stopping', 'stopped', 'shutting-down'] }];
    if (scope.owner) filters.push({ Name: `tag:${scope.owner.key}`, Values: [scope.owner.value] });
    const data = await this.call(scope, 'ec2', 'describe-instances', ['--filters', JSON.stringify(filters), ...(id ? ['--instance-ids', id] : [])]);
    return (data.Reservations || []).flatMap(r => r.Instances || []).map(raw => normalize(raw, scope));
  }
  async read(scope) {
    const identity = await this.identity(scope);
    const instances = await this.instances(scope);
    const warnings = [];
    // EC2 accepts at most 100 explicit IDs in describe-instance-status.
    for (let n = 0; n < instances.length; n += 100) {
      const batch = instances.slice(n, n + 100);
      try {
        const data = await this.call(scope, 'ec2', 'describe-instance-status', ['--include-all-instances', '--instance-ids', ...batch.map(i => i.id)]);
        for (const status of data.InstanceStatuses || []) {
          const i = batch.find(i => i.id === status.InstanceId);
          if (!i) continue;
          i.checks = { instance: status.InstanceStatus?.Status || 'unknown', system: status.SystemStatus?.Status || 'unknown' };
          i.events = (status.Events || []).map(e => ({ code: e.Code, description: e.Description, at: e.NotBefore }));
        }
      } catch (e) { warnings.push(e.message); }
    }
    return { ...identity, instances, warnings: [...new Set(warnings)] };
  }
  async action(scope, id, action) {
    // Revalidate account, ownership, current state, and protections immediately before each write.
    await this.identity(scope);
    const instance = (await this.instances(scope, id)).find(i => i.id === id);
    if (!instance) throw new Error('The instance no longer matches this connection filter.');
    assertAction(instance, action);
    const data = await this.call(scope, 'ec2', `${action}-instances`, ['--instance-ids', id]);
    const changes = data[action === 'start' ? 'StartingInstances' : 'StoppingInstances'];
    if (!changes?.find(i => i.InstanceId === id)) throw new Error('AWS did not confirm the requested change. Refresh the status before retrying.');
    return changes.find(i => i.InstanceId === id).CurrentState?.Name || (action === 'start' ? 'pending' : 'stopping');
  }
}

export function normalize(raw, scope) {
  const tags = Object.fromEntries((raw.Tags || []).map(t => [t.Key, t.Value]));
  const protectedInstance = Object.entries(scope.protectedTags || { Environment: ['production', 'prod'] }).some(([k, values]) => values.includes(tags[k]));
  return { id: raw.InstanceId, name: tags.Name || raw.InstanceId, state: raw.State?.Name || 'unknown', type: raw.InstanceType,
    az: raw.Placement?.AvailabilityZone, privateIp: raw.PrivateIpAddress || '', publicIp: raw.PublicIpAddress || '',
    launchedAt: raw.LaunchTime, rootDevice: raw.RootDeviceType, lifecycle: raw.InstanceLifecycle || 'on-demand',
    protected: protectedInstance, managed: Boolean(tags['aws:autoscaling:groupName']), tags,
    checks: { instance: 'unknown', system: 'unknown' }, events: [] };
}

export function assertAction(i, action) {
  if (!['start', 'stop'].includes(action)) throw new Error('Invalid action.');
  if (i.protected) throw new Error('Instance protected by its tags.');
  if (i.managed) throw new Error('Instance managed by Auto Scaling. Manage its group through AWS.');
  if (i.rootDevice !== 'ebs' || i.lifecycle === 'spot') throw new Error('Controls are only available for on-demand EBS instances.');
  if (i.state !== (action === 'start' ? 'stopped' : 'running')) throw new Error('The state changed or the instance is transitioning. Refresh before continuing.');
}
