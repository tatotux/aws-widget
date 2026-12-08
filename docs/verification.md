# Local verification · October 22, 2026

## Initial implementation

Nimbus was installed in Übersicht, and its native menu bar application was confirmed running in **demo mode**. The local service responds at `http://127.0.0.1:3847`. No AWS credentials or services were queried, and no real instances were modified.

## Completed checks

- `npm config get registry`: `https://registry.npmjs.org/` for this project.
- `npm run check`: JavaScript syntax passed.
- `npm test`: **11 tests passed**. These use an injected CLI runner and local HTTP.
- `npm run menubar:build`: Swift/AppKit application compiled and locally signed.
- `NSWorkspace`: application identifier `local.nimbus.menubar` confirmed running.
- Übersicht local state: `nimbus-jsx` registered, visible, and without compilation errors.
- Headless Chrome: simulated start and stop, transitions, cancellation, favorites, search, connection filters, maintenance events, production protection, details, and light/dark themes.
- Lists of 0, 3, 7, and 40 instances: empty state, automatic height, and scrolling verified.
- Compact 440 × 700 and mobile 390 × 844 views: no horizontal overflow; settings dialog fits the viewport.
- Integration with the actual Übersicht server: embedded panel loaded, confirmation worked, and height adapted from 639 px with 3 instances to 819 px with 40 on the tested screen.
- Width preferences in Übersicht: 500 px verified, then restored to 440 px.
- Simulated endpoint failure: retained data, disabled controls, and recovered when the connection returned.
- No JavaScript errors in the verified browser sessions.

## English-language update

The application, accessibility labels, notifications, errors, activity messages, menu bar app, demo events, command output, configuration examples, tests, and documentation use English. Formatted dates and times use `en-US`. Proper product names such as Übersicht remain unchanged. Existing AWS resource names and tag values are displayed as provided by AWS.

After translation, all 11 existing tests and syntax checks passed. Browser checks verified English confirmations, simulated start/stop transitions, activity, maintenance events, details, search, settings, empty states, both themes, scrolling, compact/mobile layouts, and the installed Übersicht widget. All six screenshots were regenerated in English, with no page errors. The native app was rebuilt and the installed widget was reloaded.

## Local screenshots

`artifacts/` is excluded from Git. Its screenshots contain simulated data only. Screenshots are regenerated after visual changes to reflect the current interface language.

## Live verification still required

Real credentials, applied IAM policies, live SSO, real EC2 transitions, and notification permissions have not been tested. Browser interaction was checked in Chrome against the Übersicht server; native Accessibility permission and the interaction shortcut depend on the user's configuration. Automatic startup is implemented and documented but has not been installed. Activity history stays in memory.

Live mode requires explicit `config.local.json` configuration. Start with `readOnly: true`; verify the account, region, and ownership filter before enabling actions.
