import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, access, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = await loadConfig();
const command = process.argv[2];
const xml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const plist = data => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${data}</dict></plist>\n`;
const string = (key, value) => `<key>${xml(key)}</key><string>${xml(value)}</string>`;
const array = (key, values) => `<key>${xml(key)}</key><array>${values.map(v => `<string>${xml(v)}</string>`).join('')}</array>`;
const appPath = join(root, 'build', 'Nimbus.app');
const agents = join(homedir(), 'Library', 'LaunchAgents');
const labels = ['local.nimbus.service', 'local.nimbus.menubar'];
const uid = String(process.getuid());
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' });
const bootout = file => { try { execFileSync('/bin/launchctl', ['bootout', `gui/${uid}`, file], { stdio: 'ignore' }); } catch { /* Not loaded is fine. */ } };
if (process.platform !== 'darwin') throw new Error('Desktop integration requires macOS. The panel and tests run with Node.');

async function build() {
  const contents = join(appPath, 'Contents');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  await mkdir(join(root, 'build', 'swift-cache'), { recursive: true });
  run('/usr/bin/swiftc', [join(root, 'macos', 'Nimbus.swift'), '-o', join(contents, 'MacOS', 'Nimbus'), '-framework', 'Cocoa', '-module-cache-path', join(root, 'build', 'swift-cache')]);
  await writeFile(join(contents, 'Info.plist'), plist(string('CFBundleExecutable', 'Nimbus') + string('CFBundleIdentifier', 'local.nimbus.menubar') + string('CFBundleName', 'Nimbus') + string('CFBundleVersion', '1') + string('CFBundleShortVersionString', '1.0.0') + string('CFBundlePackageType', 'APPL') + string('LSMinimumSystemVersion', '12.0') + '<key>LSUIElement</key><true/>' + string('NimbusPort', config.port)));
  run('/usr/bin/codesign', ['--force', '--sign', '-', appPath]);
  console.log(`Native app built: ${appPath}\nRun npm run menubar:open to open it.`);
}
if (command === 'build') await build();
else if (command === 'widget') {
  const dir = join(homedir(), 'Library', 'Application Support', 'Übersicht', 'widgets');
  await mkdir(dir, { recursive: true });
  const destination = join(dir, 'nimbus.jsx');
  try { await access(destination); throw new Error(`${destination} already exists. Back up or remove your version before reinstalling.`); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const source = (await readFile(join(root, 'ubersicht', 'nimbus.jsx'), 'utf8')).replace('127.0.0.1:3847', `127.0.0.1:${config.port}`);
  await writeFile(destination, source, { flag: 'wx' });
  console.log(`Widget installed: ${destination}\nOpen Übersicht and configure its interaction shortcut and Accessibility permission.`);
} else if (command === 'service') {
  await access(join(appPath, 'Contents', 'MacOS', 'Nimbus'));
  const logDir = join(homedir(), 'Library', 'Logs', 'Nimbus');
  await mkdir(logDir, { recursive: true }); await mkdir(agents, { recursive: true });
  const nodeAgent = plist(string('Label', labels[0]) + array('ProgramArguments', [process.execPath, join(root, 'src', 'server.js')]) + string('WorkingDirectory', root) + '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>' + '<key>EnvironmentVariables</key><dict>' + string('PATH', `${resolve(process.execPath, '..')}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`) + string('NIMBUS_CONFIG', resolve(process.env.NIMBUS_CONFIG || join(root, 'config.local.json'))) + '</dict>' + string('StandardOutPath', join(logDir, 'service.log')) + string('StandardErrorPath', join(logDir, 'service-error.log')));
  const menuAgent = plist(string('Label', labels[1]) + array('ProgramArguments', [join(appPath, 'Contents', 'MacOS', 'Nimbus')]) + '<key>RunAtLoad</key><true/>' + string('StandardErrorPath', join(logDir, 'menubar-error.log')));
  // Ensure the service has a concrete config path, also in demo mode.
  const configPath = resolve(process.env.NIMBUS_CONFIG || join(root, 'config.local.json'));
  try { await access(configPath); } catch { await writeFile(configPath, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' }); }
  for (const [n, content] of [nodeAgent, menuAgent].entries()) {
    const file = join(agents, `${labels[n]}.plist`);
    bootout(file); await writeFile(file, content); run('/bin/launchctl', ['bootstrap', `gui/${uid}`, file]);
  }
  console.log(`Service and menu bar app installed for your user. Logs: ${logDir}\nTo remove them: npm run service:uninstall`);
} else if (command === 'uninstall') {
  for (const label of labels) { const file = join(agents, `${label}.plist`); bootout(file); try { await unlink(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  console.log('Automatic startup removed. The widget and app remain; you can delete them manually.');
} else throw new Error('Use widget, build, service, or uninstall.');
