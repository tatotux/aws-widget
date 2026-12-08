import Cocoa

// A native, dependency-free menu bar companion. AWS is called only by the Node service.
struct Snapshot: Decodable {
    struct Summary: Decodable { let total: Int; let running: Int; let stopped: Int; let transitioning: Int; let alerts: Int; let errors: Int }
    struct Scope: Decodable {
        struct Instance: Decodable {
            let id: String; let name: String; let state: String
        }
        let label: String; let profile: String; let region: String
        let instances: [Instance]; let error: String?; let lastSuccess: String?
    }
    let mode: String; let readOnly: Bool; let summary: Summary; let scopes: [Scope]
}

class NimbusApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var status: NSStatusItem!
    private var timer: Timer?
    private var snapshot: Snapshot?
    private var connected = false
    private var fetching = false
    private let base: URL = {
        let port = Bundle.main.object(forInfoDictionaryKey: "NimbusPort") as? String ?? "3847"
        return URL(string: "http://127.0.0.1:\(port)")!
    }()
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.image = NSImage(systemSymbolName: "cloud", accessibilityDescription: "Nimbus EC2")
        status.button?.imagePosition = .imageLeading
        status.button?.title = " —"
        status.button?.toolTip = "Nimbus · connecting to the local service"
        let menu = NSMenu(); menu.delegate = self; status.menu = menu
        rebuildMenu(); refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in self?.refresh() }
    }
    @objc private func refresh() {
        guard !fetching else { return }; fetching = true
        var request = URLRequest(url: base.appendingPathComponent("api/status"))
        request.timeoutInterval = 5; request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            let result = data.flatMap { try? JSONDecoder().decode(Snapshot.self, from: $0) }
            DispatchQueue.main.async {
                guard let self = self else { return }; self.fetching = false
                self.connected = error == nil && (response as? HTTPURLResponse)?.statusCode == 200 && result != nil
                if let result = result { self.snapshot = result }
                let s = self.snapshot?.summary
                let issue = !self.connected || (s?.errors ?? 0) > 0 || (s?.alerts ?? 0) > 0
                let symbol = issue ? "cloud.badge.exclamationmark" : "cloud.fill"
                self.status.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: issue ? "Nimbus needs attention" : "Nimbus EC2") ?? NSImage(systemSymbolName: "cloud", accessibilityDescription: "Nimbus")
                self.status.button?.title = self.connected ? " \(s?.running ?? 0)" : " —"
                let demo = self.snapshot?.mode == "demo" ? "DEMO · " : ""
                self.status.button?.toolTip = self.connected ? "\(demo)\(s?.running ?? 0) running · \(s?.stopped ?? 0) stopped · \(s?.alerts ?? 0) alerts · \(s?.errors ?? 0) connections with errors" : "Nimbus · service offline"
            }
        }.resume()
    }
    func menuWillOpen(_ menu: NSMenu) { rebuildMenu(); refresh() }
    private func item(_ title: String, action: Selector? = nil) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: "")
        i.target = self; return i
    }
    private func rebuildMenu() {
        guard let menu = status.menu else { return }; menu.removeAllItems()
        menu.addItem(item("Nimbus · \(snapshot?.mode == "demo" ? "DEMO" : "AWS EC2")"))
        if !connected { menu.addItem(item("Service offline · run npm start")) }
        if let s = snapshot {
            menu.addItem(item("\(s.summary.running) running · \(s.summary.stopped) stopped · \(s.summary.alerts) alerts"))
            if s.readOnly { menu.addItem(item("Live mode · read-only")) }
            if s.summary.errors > 0 { menu.addItem(item("⚠ \(s.summary.errors) connections out of date")) }
            menu.addItem(.separator())
            for scope in s.scopes {
                let parent = item("\(scope.label)\(scope.error != nil ? " · ⚠" : "")")
                let sub = NSMenu()
                sub.addItem(item("\(scope.profile) · \(scope.region)"))
                if scope.error != nil || !connected { sub.addItem(item("Last known status · unconfirmed")) }
                for i in scope.instances.prefix(50) {
                    let mark = i.state == "running" ? "●" : i.state == "stopped" ? "○" : "◐"
                    sub.addItem(item("\(mark) \(i.name) · \(i.state)"))
                }
                if scope.instances.count > 50 { sub.addItem(item("+\(scope.instances.count - 50) more in the panel")) }
                parent.submenu = sub; menu.addItem(parent)
            }
        }
        menu.addItem(.separator())
        menu.addItem(item("Open panel…", action: #selector(openPanel)))
        menu.addItem(item("Refresh menu bar", action: #selector(refresh)))
        menu.addItem(.separator())
        menu.addItem(item("Quit Nimbus", action: #selector(quit)))
    }
    @objc private func openPanel() { NSWorkspace.shared.open(base) }
    @objc private func quit() { NSApp.terminate(nil) }
}
let app = NSApplication.shared
let delegate = NimbusApp()
app.delegate = delegate
app.run()
