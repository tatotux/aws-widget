// Copy with `npm run widget:install`. Start the Node service before opening Übersicht.
// Adjust top/right/width below to move the widget. No AWS credentials live here.
const base = 'http://127.0.0.1:3847';
export const refreshFrequency = 15000;
export const command = `curl --silent --show-error --max-time 3 ${base}/api/status`;
export const className = `
  top: 34px;
  right: 30px;
  width: 440px;
  max-width: calc(100vw - 40px);
  pointer-events: auto;
  font-family: -apple-system, BlinkMacSystemFont, sans-serif;
`;
let lastHeight = 760;
export const init = (dispatch) => {
  const listener = (event) => {
    const frame = document.getElementById('nimbus-desktop-frame');
    if (event.origin !== base || event.source !== frame?.contentWindow || event.data?.type !== 'nimbus:resize') return;
    const height = Number(event.data.height);
    if (!Number.isFinite(height)) return;
    lastHeight = Math.min(Math.max(200, height), window.innerHeight - 75);
    frame.style.height = `${lastHeight}px`;
    const width = Number(event.data.width);
    if (Number.isFinite(width) && frame.parentElement) frame.parentElement.style.width = `${Math.min(Math.max(360, width), 560)}px`;
  };
  // Remove the listener from the previous hot-reloaded widget instance.
  if (window.__nimbusResizeListener) window.removeEventListener('message', window.__nimbusResizeListener);
  window.__nimbusResizeListener = listener;
  window.addEventListener('message', listener);
};
export const render = ({ output, error }) => {
  let available = false;
  try { available = !error && JSON.parse(output).mode; } catch (_) {}
  if (!available) return <div style={{ padding: 22, borderRadius: 20, color: '#e5edf5', background: 'rgba(24,34,45,.94)', border: '1px solid #ffffff18', fontSize: 12 }}><b>Nimbus is offline</b><p>Start the service with <code>npm start</code>.</p><small>Retrying every 15 seconds…</small></div>;
  return <iframe id="nimbus-desktop-frame" title="Nimbus — EC2 instances" src={`${base}/?view=widget&maxHeight=${window.innerHeight - 75}`} style={{ width: '100%', height: lastHeight, maxHeight: 'calc(100vh - 75px)', border: 0, borderRadius: 22, background: 'transparent', colorScheme: 'dark' }} allow="clipboard-write" />;
};
