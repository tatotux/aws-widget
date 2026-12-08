# Nimbus

**Your cloud, at a glance.** An EC2 companion for macOS: an Übersicht desktop widget, a local dashboard, and a native menu bar app. The entire application, source code, messages, and documentation are in English, with macOS-inspired dark and light themes.

An independent project using **Node.js 22+**, standard modules, and **AWS CLI v2**. No AWS SDK, external services, or private packages. The project `.npmrc` selects the public `https://registry.npmjs.org/` registry without changing your global npm configuration. There are no runtime or development dependencies.

## Try it without AWS

```sh
npm start
```

Open **http://127.0.0.1:3847**. No `npm install` is needed. The default is **demo mode**: it does not inspect profiles, read credentials, or run AWS CLI. Demo data stays in memory and resets when the service restarts.

- Start or stop an instance, confirm the action, and watch its 4-second transition.
- Open **Settings → 40 + scroll** to try a large list, or **Empty** to try the empty state.
- Star favorites, filter by connection, search by name/ID/IP/type/region, and click an instance name for details.
- Choose a theme, width, and a maximum of 3, 5, or 8 rows. The widget grows up to that limit, then scrolls. On the sample desktop, you can also drag its lower-right corner.
- **Activity** shows the last 50 events in the current session. Favorites and visual preferences stay in each browser or WebView's local storage.
- Notifications are optional and work only while the panel remains open, if supported by the browser. The menu bar app does not send its own notifications.
- The compact view is **http://127.0.0.1:3847/?view=widget**.

The sample desktop is a **preview**. Install the Übersicht widget and native app below to display Nimbus on your actual desktop and menu bar.

## Install on macOS

### 1. Übersicht widget

Install [Übersicht](https://tracesof.net/uebersicht/) from its official site, or with Homebrew:

```sh
brew install --cask ubersicht
npm run widget:install
```

The installer copies `ubersicht/nimbus.jsx` to `~/Library/Application Support/Übersicht/widgets/nimbus.jsx`. It stops if that file already exists to protect your customizations. Open Übersicht and configure its **interaction shortcut** and **Accessibility permission**; use the shortcut to click controls and scroll. If your version supports interaction without a modifier, you can enable that in its preferences.

Keep `npm start` running. Edit `top`, `right`, and `width` in the installed copy to position the widget. You can also adjust its width in Settings. The iframe height adapts to its content and available screen space. The instance list scrolls; on very small screens, the embedded view may also scroll.

The widget loads the local panel. It contains no credentials or shell commands assembled from instance names. Übersicht checks availability every 15 seconds; the panel reads the local cache every 2 seconds.

### 2. Native menu bar icon

You need the Xcode command line tools (`xcode-select --install` if missing).

```sh
npm run menubar:build
npm run menubar:open
```

This compiles `macos/Nimbus.swift` with AppKit and locally signs `build/Nimbus.app`. No Electron, Python, SwiftBar, or external npm packages are needed. The icon displays the number of running instances. Its menu lists counts, connections, and individual instance states. It says **DEMO** when using simulated data. A warning symbol indicates alerts or connection problems; a dash indicates an offline service. It reads the local cache every 10 seconds. Start/stop controls remain in the panel with confirmation.

### 3. Automatic startup (optional)

Stop your manual `npm start` process and quit any running Nimbus menu bar app first. With the native app built:

```sh
npm run service:install
```

This installs two LaunchAgents for **your user**: the Node service and the menu bar app. They store absolute paths to Node and the project. Reinstall them if you move the project or remove that Node version. `config.local.json` is created if it does not exist. If AWS CLI is installed outside Homebrew's paths, set `awsBinary` to its absolute path.

Logs are in `~/Library/Logs/Nimbus/`. The Node service restarts if it exits. Quitting the menu bar app leaves it closed until you reopen it or sign in again. To remove automatic startup:

```sh
npm run service:uninstall
```

You can then delete the installed widget and `build/Nimbus.app` manually. Your AWS profiles and credentials are never modified.

## Connect to live AWS

### Identity, ownership, and regions

AWS CLI uses the credentials for your selected profile. **EC2 does not automatically assign ownership to individual IAM users**: it may return every instance your account and permissions allow you to see. Nimbus uses explicit connections for each **profile + region**, with an exact, configurable `Owner` tag filter. It does not silently discover accounts or regions.

```sh
# Read local profile names only; no AWS service calls:
npm run profiles

# Configure or authenticate your profile outside the widget:
aws configure sso --profile personal
aws sso login --profile personal
aws sts get-caller-identity --profile personal --region us-east-1

cp config.example.json config.local.json
```

Edit `config.local.json`:

```json
{
  "mode": "live",
  "port": 3847,
  "pollSeconds": 30,
  "readOnly": true,
  "awsBinary": "/opt/homebrew/bin/aws",
  "demoCount": 7,
  "scopes": [
    {
      "id": "personal-east",
      "label": "Personal · Virginia",
      "profile": "personal",
      "region": "us-east-1",
      "expectedAccountId": "123456789012",
      "owner": { "key": "Owner", "value": "your-username" },
      "allowAllVisible": false,
      "protectedTags": { "Environment": ["production", "prod"] }
    }
  ]
}
```

Replace the executable path with the result of `command -v aws`, enter your real account ID, and set `Owner` to the value on your instances. Nimbus verifies `expectedAccountId` with STS before each inventory read and action. A mismatch blocks that connection. Add another entry with a unique `id` for each additional region or profile. There is a maximum of 20 connections, with at most 3 queried concurrently.

To display every visible instance, **remove `owner`** and set `allowAllVisible: true`. Nimbus does not infer ownership from SSO role names because they do not reliably identify an instance owner. A display filter does not replace IAM permissions.

Restart Node after editing configuration. If using the LaunchAgent:

```sh
launchctl kickstart -k gui/$(id -u)/local.nimbus.service
```

Start with `readOnly: true`. After verifying the account and inventory, change it to `readOnly: false` and restart to enable controls. Visual settings never enable live AWS or writes.

If you change `port`, reinstall the widget after backing up its installed copy, rebuild the menu bar app, and reinstall the agents. You can also set `NIMBUS_CONFIG` to an absolute path to another configuration file.

### Minimum permissions

[docs/iam-policy.example.json](docs/iam-policy.example.json) provides an example policy with `DescribeInstances`, `DescribeInstanceStatus`, `StartInstances`, and `StopInstances`. Writes require the configured **Owner** tag and are denied for `Environment=production/prod` and Auto Scaling instances. Replace the account, region, and owner before applying it. Omit write permissions for monitoring only. STS `GetCallerIdentity` verifies the active identity.

The example is never applied automatically. Local protection tags are configurable; reflect any changes in IAM too. The policy does not restrict `Describe*` reads by tag: Nimbus uses its owner filter to determine what it queries and displays.

### Operations and limitations

All remote operations use **AWS CLI**, separate arguments, and `shell: false`. AWS CLI handles credentials, roles, SSO, and pagination. Nimbus does not store access keys.

```text
aws sts get-caller-identity
aws ec2 describe-instances --filters '[...]'
aws ec2 describe-instance-status --include-all-instances --instance-ids ...
aws ec2 start-instances --instance-ids i-...
aws ec2 stop-instances --instance-ids i-...
```

Every command includes `--profile`, `--region`, JSON output, timeouts, and a disabled output pager. Health requests include at most 100 explicit IDs each. Data pagination remains enabled.

- Before each write, Nimbus rechecks identity, account, ownership filter, protection tags, and current state.
- Controls only start stopped, on-demand EBS instances or stop running, on-demand EBS instances. Spot, instance-store, Auto Scaling, protected production, and transitioning instances are blocked. There are no terminate, forced-stop, or bulk actions.
- Confirmation shows the instance, profile, region, and account. An accepted request means **submitted**, not completed. Subsequent polling confirms the observed state.
- AWS reads are eventually consistent. Nimbus temporarily retains a transition until AWS confirms its destination, for up to 2 minutes, then returns to the observed state.
- Health checks describe **EC2**, not application readiness. CPU, RAM, and cost figures are not fabricated. RAM monitoring would require an agent and additional metrics.
- A failed connection retains its previous inventory with a warning and disabled controls; other connections keep refreshing. If only health permissions fail, inventory remains available with unknown checks and a warning.
- Maintenance events appear in details and count toward attention. SSO errors provide a command to authenticate again in Terminal.
- Details can copy an instance ID, private IP, or SSM command. The widget does not execute SSM sessions. Those require the Session Manager plugin, agent, and additional permissions.
- Stopping an instance does not delete its disks or guarantee zero cost. EBS volumes continue to incur charges, and the public IP may change when restarted.

## Architecture and local security

```text
Übersicht iframe ─┐
Local browser ────┼─→ Node on 127.0.0.1:3847 ─→ AWS CLI ─→ AWS
Menu bar app ─────┘          │
                       In-memory demo (default)
```

The server binds only to loopback and serves a fixed asset list. It rejects unrecognized Hosts and Origins and does not enable CORS. Writes require JSON, a random session token, and explicit confirmation. CSP permits embedding only by the service itself and Übersicht on port 41416. If your installation uses another port, adjust `frame-ancestors` in `src/server.js`.

This is a tool for your local macOS session, not a multiuser service. A process already running as your user can invoke AWS CLI directly. Do not expose this port through a proxy or tunnel. Nimbus does not log secrets or raw AWS CLI diagnostics. Its local, temporary activity history does not replace CloudTrail. Local configuration and generated artifacts are excluded from Git.

## Verification

```sh
npm run check
npm test
npm run menubar:build
```

Tests use `node:test` and an injected CLI runner. They cover exact owner filters, account mismatches, permissions, protections, write revalidation, delegated pagination, health batches, transitions, duplicate requests, stale-cache behavior, and HTTP defenses. Live AWS writes are not tested automatically. See [docs/verification.md](docs/verification.md) for the local verification record.

## Recommended next steps

1. **Cost and forgotten-instance reminders:** AWS Budgets alerts and time since `LaunchTime`. Do not automatically stop instances based only on age. Cost Explorer and Budgets require their own permissions and do not provide instant data.
2. **CPU and networking:** small charts using `aws cloudwatch get-metric-data`, polled less frequently. RAM and disk metrics require CloudWatch Agent. Distinguish missing data from zero.
3. **End-of-day review:** reminders to review development instances and confirm stops individually. Keep production and managed groups outside that workflow.
4. **Persistent alerts:** native notifications for expired SSO sessions, maintenance, and health failures, even when the panel is closed, with deduplication and quiet hours.
5. **Developer workspace:** optional modules for pipeline and PR status, expiring certificates, and endpoint health. These would extend the project beyond AWS CLI.

## Official references

- [Übersicht: widget development and interaction](https://github.com/felixhageloh/uebersicht)
- [AWS CLI: describe-instances and tag filters](https://docs.aws.amazon.com/cli/latest/reference/ec2/describe-instances.html)
- [AWS CLI: EC2 health checks and events](https://docs.aws.amazon.com/cli/latest/reference/ec2/describe-instance-status.html)
- [AWS CLI: start-instances](https://docs.aws.amazon.com/cli/latest/reference/ec2/start-instances.html)
- [AWS CLI: stop-instances](https://docs.aws.amazon.com/cli/latest/reference/ec2/stop-instances.html)
- [Apple: NSStatusItem](https://developer.apple.com/documentation/appkit/nsstatusitem)

MIT licensed. Not affiliated with AWS or Übersicht. Ready to upload to your own repository; nothing is published automatically.

## Credits

Created by Eduardo Uribe ([@tatotux](https://github.com/tatotux)). Released under the [MIT License](LICENSE).

If you fork it or ship something based on it, please keep the copyright notice and add a link back to https://github.com/tatotux/aws-widget.

## Related projects

- [arduino-lab](https://github.com/tatotux/arduino-lab): a PLC-style block editor and simulator for Arduino Uno.
- [plc-basics](https://github.com/tatotux/plc-basics): learn PLC programming for free, with a tiny Structured Text simulator in Node.js.
- [sudoku](https://github.com/tatotux/sudoku): an offline Sudoku PWA.
