const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const storage = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`nimbus.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`nimbus.${key}`, JSON.stringify(value)); } catch { /* WebView may disable persistent storage. */ } }
};
const params = new URLSearchParams(location.search);
const widgetView = params.get('view') === 'widget';
if (widgetView) document.body.classList.add('widget-view');
$('#compact-link').href = '/?view=widget';
const labels = { running: 'Running', stopped: 'Stopped', pending: 'Starting…', stopping: 'Stopping…', 'shutting-down': 'Shutting down…', terminated: 'Terminated', unknown: 'Unknown' };
let data, token, currentFilter = 'all', currentScope = 'all', search = '', pendingAction, busy = false, online = true;
let favorites = new Set(storage.get('favorites', []));
let notificationEnabled = storage.get('notifications', false), previousInstances;
let toastTimer, retryTimer;
const settings = { theme: storage.get('theme', 'dark'), rows: storage.get('rows', '5'), width: storage.get('width', '440') };
function applySettings() {
  const light = settings.theme === 'light' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  document.body.classList.toggle('light', light);
  document.documentElement.style.setProperty('--max-rows', settings.rows);
  document.documentElement.style.setProperty('--widget-width', `${settings.width}px`);
  $('#theme').value = settings.theme; $('#list-size').value = settings.rows; $('#widget-width').value = settings.width;
}
applySettings();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applySettings);
function toast(message, error = false) {
  clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').classList.toggle('error', error); $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, error ? 6500 : 3500);
}
async function request(path, body) {
  const response = await fetch(path, { cache: 'no-store', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nimbus-Token': token }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(55000) });
  const result = await response.json();
  if (response.status === 403 && body) { const session = await fetch('/api/session', { cache: 'no-store' }); token = (await session.json()).token; }
  if (!response.ok) throw new Error(result.error || 'The service did not respond.');
  return result;
}
function allInstances() { return (data?.scopes || []).flatMap(s => s.instances.map(i => ({ ...i, scope: s, key: `${s.id}:${i.id}` }))); }
function attention(i) { return i.events.length > 0 || i.state === 'running' && [i.checks.instance, i.checks.system].includes('impaired'); }
function canOperate(i) { return online && !data.readOnly && !i.scope.error && i.rootDevice === 'ebs' && i.lifecycle !== 'spot' && !i.protected && !i.managed && ['running', 'stopped'].includes(i.state); }
function disabledReason(i) {
  if (!online) return 'Service offline';
  if (i.scope.error) return 'Connection out of date';
  if (data.readOnly) return 'Read-only';
  if (i.protected) return 'Protected by its tags';
  if (i.managed) return 'Managed by Auto Scaling';
  if (i.lifecycle === 'spot' || i.rootDevice !== 'ebs') return 'Controls available only for on-demand EBS instances';
  return 'Operation in progress';
}
function notifyChanges(items) {
  const next = new Map(items.map(i => [i.key, { state: i.state, alert: attention(i) }]));
  if (previousInstances && notificationEnabled && 'Notification' in window && Notification.permission === 'granted') {
    const changes = items.filter(i => !i.scope.error && previousInstances.has(i.key) && (previousInstances.get(i.key).state !== i.state || (!previousInstances.get(i.key).alert && attention(i))));
    if (changes.length) {
      try { new Notification(`${data.mode === 'demo' ? '[Demo] ' : ''}Nimbus · ${changes.length} change${changes.length > 1 ? 's' : ''}`, { body: changes.slice(0, 3).map(i => `${i.name}: ${labels[i.state]}${attention(i) ? ' · needs attention' : ''}`).join('\n'), tag: 'nimbus-updates' }); } catch { /* Some desktop WebViews do not implement notifications. */ }
    }
  }
  previousInstances = next;
}
function render() {
  if (!data) return;
  const all = allInstances(), scoped = all.filter(i => currentScope === 'all' || i.scope.id === currentScope);
  const shown = scoped.filter(i => (currentFilter !== 'favorites' || favorites.has(i.key)) && (currentFilter !== 'attention' || attention(i)) && [i.name, i.id, i.type, i.publicIp, i.privateIp, i.scope.profile, i.scope.region, labels[i.state]].join(' ').toLowerCase().includes(search.toLowerCase())).sort((a, b) => Number(favorites.has(b.key)) - Number(favorites.has(a.key)) || a.name.localeCompare(b.name));
  $('#running-count').textContent = scoped.filter(i => i.state === 'running').length;
  $('#stopped-count').textContent = scoped.filter(i => i.state === 'stopped').length;
  $('#alert-count').textContent = scoped.filter(attention).length;
  $('#total-count').textContent = scoped.length;
  $('#connection-caption').textContent = `${scoped.length} instance${scoped.length !== 1 ? 's' : ''} · ${currentScope === 'all' ? 'Your workspace' : data.scopes.find(s => s.id === currentScope)?.profile}`;
  const isDemo = data.mode === 'demo';
  $('#mode-pill').textContent = isDemo ? 'DEMO' : data.readOnly ? 'AWS · READ-ONLY' : 'AWS · LIVE';
  $('#mode-pill').classList.toggle('live', !isDemo);
  $('#mode-description').textContent = isDemo ? 'Your test cloud. No AWS changes.' : 'Connected through AWS CLI';
  $('#demo-settings').hidden = !isDemo;
  $('#poll-label').textContent = `Refreshes every ${isDemo ? 2 : data.pollSeconds} s`;
  $('#region-label').textContent = currentScope === 'all' ? `${new Set(data.scopes.map(s => s.region)).size} regions` : data.scopes.find(s => s.id === currentScope)?.region;
  const scopeOptions = '<option value="all">All workspaces</option>' + data.scopes.map(s => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
  if ($('#scope').innerHTML !== scopeOptions) { $('#scope').innerHTML = scopeOptions; $('#scope').value = currentScope; }
  const issues = data.scopes.filter(s => currentScope === 'all' || s.id === currentScope).flatMap(s => [s.error ? `${s.label}: ${s.error} ${s.lastSuccess ? 'Showing the last successful data; controls are disabled.' : 'No data available.'}` : '', ...s.warnings.map(w => `${s.label}: ${w} Health data unavailable.`)]).filter(Boolean);
  if (!online) issues.unshift('Local service offline. Showing the last known status; controls are disabled.');
  $('#connection-errors').innerHTML = issues.map(m => `<div class="error-box">${esc(m)}</div>`).join('');
  let html = shown.map(i => {
    const on = i.state === 'running', warning = attention(i), fav = favorites.has(i.key), stateLabel = labels[i.state] || i.state;
    const health = warning ? (i.checks.instance === 'impaired' || i.checks.system === 'impaired' ? 'Check health' : 'Maintenance') : (on && [i.checks.instance, i.checks.system].every(c => c === 'ok') ? '2/2 checks' : on ? 'Checks unconfirmed' : '');
    return `<article class="instance" data-key="${esc(i.key)}"><div class="machine-icon ${warning ? 'warning' : on ? 'on' : ''}" aria-hidden="true">${warning ? '!' : '▤'}</div><div class="instance-info"><div class="name-line"><button class="instance-name" data-detail="${esc(i.key)}" title="View details for ${esc(i.name)}">${esc(i.name)}</button>${i.protected ? '<span class="protected-icon" title="Protected instance" aria-label="Protected">◇</span>' : ''}</div><div class="instance-meta"><span>${esc(i.type)}</span><span class="meta-dot">·</span><span>${esc(i.scope.region)}</span></div><div class="status-line ${warning ? 'is-warning' : on ? 'is-running' : ''}"><i class="dot ${esc(i.state)}"></i>${esc(stateLabel)}${health ? `<span class="health-note" style="${warning ? '' : 'color:var(--muted)'}">· ${esc(health)}</span>` : ''}</div></div><div class="instance-actions"><button class="favorite ${fav ? 'selected' : ''}" data-favorite="${esc(i.key)}" aria-label="${fav ? 'Remove' : 'Add'} ${esc(i.name)} ${fav ? 'from' : 'to'} favorites" aria-pressed="${fav}">${fav ? '★' : '☆'}</button><button class="power ${on ? 'stop' : 'start'}" data-action="${esc(i.key)}" ${canOperate(i) ? '' : 'disabled'} aria-label="${on ? 'Stop' : 'Start'} ${esc(i.name)}" title="${canOperate(i) ? `${on ? 'Stop' : 'Start'} ${esc(i.name)}` : esc(disabledReason(i))}">⏻</button></div></article>`;
  }).join('');
  if (!shown.length) html = `<div class="empty"><b>${search ? 'No matching instance found.' : currentFilter === 'favorites' ? 'Your essentials, one click away.' : currentFilter === 'attention' ? 'All quiet here.' : 'Room for your next idea.'}</b>${search ? 'Try another name, ID, or region.' : currentFilter === 'favorites' ? 'Star an instance to keep it close.' : currentFilter === 'attention' ? 'No alerts for the displayed instances.' : isDemo ? 'Add instances in Settings to try the widget.' : 'Check the region and Owner filter for this connection.'}</div>`;
  if ($('#instances').innerHTML !== html) $('#instances').innerHTML = html;
  const stale = !online || data.summary.errors > 0;
  $('#sync-dot').className = `dot ${stale ? 'alert' : 'running'}`;
  const success = data.scopes.map(s => s.lastSuccess).filter(Boolean).sort()[0];
  const age = success ? Math.max(0, Math.floor((Date.now() - Date.parse(success)) / 1000)) : null;
  $('#sync-label').textContent = !online ? 'Service offline' : data.summary.errors ? 'Connection incomplete' : age === null ? 'Waiting for the first update…' : age < 5 ? 'Updated just now' : `Updated ${age < 60 ? `${age} s` : `${Math.floor(age / 60)} min`} ago`;
  $('#activity-items').innerHTML = data.activity.length ? data.activity.map(e => `<div class="event"><time>${new Date(e.at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</time><p>${esc(e.message)}</p></div>`).join('') : '<p class="fine-print">State changes will appear here. History resets when the service stops.</p>';
  $('#account-info').textContent = data.scopes.map(s => `${s.profile} · ${s.region} · account ${s.account || 'unverified'}`).join('\n');
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.filter === currentFilter));
  notifyChanges(all);
  reportSize();
}
function reportSize() {
  if (widgetView) {
    const list = $('#instances');
    const chrome = $('#widget').getBoundingClientRect().height - list.getBoundingClientRect().height;
    const limit = Number(params.get('maxHeight')) || window.innerHeight;
    const available = Math.max(90, Math.min(1600, limit) - chrome - 3);
    document.documentElement.style.setProperty('--available-list-height', `${available}px`);
  }
  if (widgetView && window.parent !== window) window.parent.postMessage({ type: 'nimbus:resize', height: Math.ceil($('#widget').getBoundingClientRect().height) + 3, width: Number(settings.width) }, '*');
}
window.addEventListener('resize', reportSize);
new ResizeObserver(reportSize).observe($('#widget'));
async function poll() {
  clearTimeout(retryTimer);
  try { data = await request('/api/status'); online = true; render(); }
  catch { online = false; if (data) render(); else { $('#instances').innerHTML = '<div class="empty"><b>Nimbus is offline.</b>Start the service with <code>npm start</code>.<br>Retrying in a few seconds.</div>'; $('#sync-label').textContent = 'Service offline'; } }
  retryTimer = setTimeout(poll, 2000);
}
async function refresh() {
  if (busy) return;
  busy = true; $('#refresh').classList.add('spinning');
  try { data = await request('/api/refresh', {}); online = true; render(); }
  catch (e) { toast(e.message, true); }
  finally { busy = false; $('#refresh').classList.remove('spinning'); }
}
$('#refresh').addEventListener('click', refresh);
$('#scope').addEventListener('change', e => { currentScope = e.target.value; render(); });
$$('[data-filter]').forEach(b => b.addEventListener('click', () => { currentFilter = b.dataset.filter; render(); }));
$('#search-toggle').addEventListener('click', () => { const open = $('#search-wrap').hidden; $('#search-wrap').hidden = !open; $('#search-toggle').setAttribute('aria-expanded', open); if (open) $('#search').focus(); else { search = ''; $('#search').value = ''; render(); } reportSize(); });
$('#search').addEventListener('input', e => { search = e.target.value; render(); });
$('#activity-toggle').addEventListener('click', () => { const open = $('#activity').hidden; $('#activity').hidden = !open; $('#activity-toggle').setAttribute('aria-expanded', open); reportSize(); });
function openSettings() { $('#settings-dialog').showModal(); updateNotificationButton(); }
$('#settings').addEventListener('click', openSettings); $('#settings-top').addEventListener('click', openSettings);
$('#theme').addEventListener('change', e => { settings.theme = e.target.value; storage.set('theme', settings.theme); applySettings(); });
$('#list-size').addEventListener('change', e => { settings.rows = e.target.value; storage.set('rows', settings.rows); applySettings(); });
$('#widget-width').addEventListener('input', e => { settings.width = e.target.value; storage.set('width', settings.width); applySettings(); reportSize(); });
$$('[data-count]').forEach(b => b.addEventListener('click', async () => {
  if (busy) return; busy = true;
  try { previousInstances = null; data = await request('/api/demo', { count: Number(b.dataset.count) }); search = ''; $('#search').value = ''; currentFilter = 'all'; currentScope = 'all'; render(); $('#settings-dialog').close(); toast(`Demo ready: ${b.dataset.count} instances.`); }
  catch (e) { toast(e.message, true); } finally { busy = false; }
}));
function updateNotificationButton() { $('#notifications').textContent = notificationEnabled ? 'Disable' : 'Enable'; }
$('#notifications').addEventListener('click', async () => {
  if (notificationEnabled) { notificationEnabled = false; storage.set('notifications', false); updateNotificationButton(); return; }
  if (!('Notification' in window)) return toast('This view does not support notifications. Enable them from your browser.', true);
  const permission = await Notification.requestPermission(); notificationEnabled = permission === 'granted'; storage.set('notifications', notificationEnabled); updateNotificationButton();
  if (!notificationEnabled) toast('Allow notifications for this site in your browser settings.', true);
});
$('#instances').addEventListener('click', e => {
  const favorite = e.target.closest('[data-favorite]'), detail = e.target.closest('[data-detail]'), action = e.target.closest('[data-action]');
  if (favorite) { const key = favorite.dataset.favorite; favorites.has(key) ? favorites.delete(key) : favorites.add(key); storage.set('favorites', [...favorites]); render(); }
  if (detail) openDetails(allInstances().find(i => i.key === detail.dataset.detail));
  if (action) {
    const i = allInstances().find(i => i.key === action.dataset.action); if (!i || !canOperate(i)) return;
    const op = i.state === 'running' ? 'stop' : 'start';
    pendingAction = { scopeId: i.scope.id, instanceId: i.id, action: op };
    $('#action-title').textContent = `${op === 'stop' ? 'Stop' : 'Start'} ${i.name}?`;
    $('#action-description').textContent = data.mode === 'demo' ? 'This is a simulation. Your AWS account will not be changed.' : op === 'stop' ? 'AWS will stop this instance with a normal shutdown. Running processes will be interrupted.' : 'AWS will start this instance. Compute charges will resume.';
    $('#confirmation-info').innerHTML = `<strong>${esc(i.name)}</strong><br><code>${esc(i.id)}</code><br>${esc(i.scope.profile)} · ${esc(i.scope.region)}<br>Account: ${esc(i.scope.account)}`;
    $('#action-note').textContent = op === 'stop' ? 'EBS volumes remain and may continue to incur charges. The public IP may change when restarted.' : 'Running does not mean the application is ready. Check its health status.';
    $('#confirm-action').textContent = `${data.mode === 'demo' ? 'Simulate ' : ''}${op === 'stop' ? 'stop' : 'start'}`;
    $('#confirm-action').classList.toggle('danger', op === 'stop'); $('#confirm-action').disabled = false;
    $('#action-dialog').showModal(); $('#cancel-action').focus();
  }
});
$('#cancel-action').addEventListener('click', () => $('#action-dialog').close());
$('#confirm-action').addEventListener('click', async () => {
  if (!pendingAction || $('#confirm-action').disabled) return;
  $('#confirm-action').disabled = true;
  try { await request('/api/action', { ...pendingAction, confirm: true }); $('#action-dialog').close(); toast('Request accepted. Waiting for the state change…'); await poll(); }
  catch (e) { toast(e.message, true); }
  finally { $('#confirm-action').disabled = false; }
});
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard.'); }
  catch { toast('Could not copy. Select the text in the details.', true); }
}
function openDetails(i) {
  if (!i) return;
  const rows = [['State', labels[i.state] || i.state], ['Profile / account', `${i.scope.profile} / ${i.scope.account || '—'}`], ['Region / zone', `${i.scope.region} / ${i.az || '—'}`], ['Type', i.type], ['Private IP', i.privateIp || '—'], ['Public IP', i.publicIp || '—'], ['Last started', i.launchedAt ? new Date(i.launchedAt).toLocaleString('en-US') : '—'], ['Instance check', i.state === 'running' ? i.checks.instance : 'Not applicable'], ['System check', i.state === 'running' ? i.checks.system : 'Not applicable'], ['Protection', i.protected ? 'By tags' : i.managed ? 'Auto Scaling' : 'No local protection']];
  $('#detail-content').innerHTML = `<header class="detail-header"><h2>${esc(i.name)}</h2><p><code>${esc(i.id)}</code></p></header><div class="details">${rows.map(([k, v]) => `<div class="detail-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}${i.events.map(ev => `<div class="error-box" style="margin:12px 0">${esc(ev.code)}<br>${esc(ev.description)}${ev.at ? `<br>${esc(new Date(ev.at).toLocaleString('en-US'))}` : ''}</div>`).join('')}<div class="detail-tools"><button class="small-button" id="copy-id">Copy ID</button><button class="small-button" id="copy-ip" ${i.privateIp ? '' : 'disabled'}>Copy private IP</button><button class="small-button" id="copy-ssm">Copy SSM command</button></div><p class="fine-print">SSM requires the agent, IAM permissions, and the Session Manager plugin. The widget only copies the command.</p><div class="section-label" style="margin-top:18px">TAGS</div>${Object.entries(i.tags).map(([k, v]) => `<div class="detail-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}</div>`;
  $('#copy-id').onclick = () => copy(i.id); $('#copy-ip').onclick = () => copy(i.privateIp);
  $('#copy-ssm').onclick = () => copy(`aws ssm start-session --target ${i.id} --profile ${i.scope.profile} --region ${i.scope.region}`);
  $('#detail-dialog').showModal();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
try { ({ token } = await request('/api/session')); } catch { /* Polling reconnects if service starts later. */ }
await poll();
