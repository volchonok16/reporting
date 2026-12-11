// Симметрика for macOS: the same editor in a window of its own, working without
// a network. A WKWebView shows the build from the bundle (AppFiles.swift); this
// file is the windows, the menu, files in and out (open panel, downloads), the
// dialogs of the page (alert/confirm/prompt) and links to the outside world.
//
// `--open <address>` starts on another page of the app (`/?new=1`);
// `--probe <file.js>`: after the page loads, runs that script (an async function
// body), prints what it returns and quits — for checks from the command line;
// with `--snapshot <file.png>` it first saves a picture of the window.

import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate {
  static let debug = Drive.enabled || UserDefaults.standard.bool(forKey: "debug")
  let files = AppFiles(resources: Bundle.main.resourceURL!)
  var windows: [EditorWindow] = []
  /// One process pool and data store for all windows: the same files, the same settings.
  lazy var configuration: WKWebViewConfiguration = {
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(files, forURLScheme: AppFiles.scheme)
    config.websiteDataStore = .default()
    // Regress (`--drive`): files of its own, never among the person's.
    if Drive.enabled, #available(macOS 14.0, *) { config.websiteDataStore = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "5E6D2A1C-0B7F-4C3A-9D1E-7A2B3C4D5E6F")!) }
    config.preferences.isElementFullscreenEnabled = true
    // The web inspector: for development only (`--drive`, or `defaults write online.simmetrika.app debug -bool true`).
    if AppDelegate.debug { config.preferences.setValue(true, forKey: "developerExtrasEnabled") }
    config.mediaTypesRequiringUserActionForPlayback = []
    // Without an account from the start: the boot skeleton of the file list, not of the landing page.
    let local = WKUserScript(source: "try{localStorage.getItem('cs.mode')||localStorage.setItem('cs.mode','local')}catch(e){}", injectionTime: .atDocumentStart, forMainFrameOnly: true)
    config.userContentController.addUserScript(local)
    // Co-editing through the app (ServerLink.swift): the page's sockets to the server.
    if let server = files.server {
      config.userContentController.add(SocketBridge(link: server), name: "csSocket")
      // Links to send (sharing) lead to the server's site, not to simmetrika://app (editor/mac-bridge.ts publicOrigin).
      let origin = (try? JSONSerialization.data(withJSONObject: [server.base.absoluteString])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
      config.userContentController.addUserScript(WKUserScript(source: "window.__csServer = \(origin)[0];", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    // «Настройки → Нейросеть»: the person's own API, its key in the Keychain (OwnAi.swift).
    config.userContentController.addScriptMessageHandler(OwnAi(), contentWorld: .page, name: "csAi")
    // Regress only (`--drive`, Drive.swift): real mouse and keys from the page's script.
    if Drive.enabled { config.userContentController.addScriptMessageHandler(Drive(), contentWorld: .page, name: "drive") }
    return config
  }()

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.mainMenu = Menu.build()
    // `--open <address>`: another start page (`/?new=1`) — for checks from the command line.
    let args = CommandLine.arguments
    let start = args.firstIndex(of: "--open").flatMap { $0 + 1 < args.count ? URL(string: args[$0 + 1], relativeTo: AppFiles.home)?.absoluteURL : nil }
    // Started by a file from Finder: its window is open already (application(_:open:) comes first).
    if windows.isEmpty { open(start ?? AppFiles.home) }
    // A newer build on the server: offered (Updater.swift).
    Updater.shared.start()
    NSApp.activate(ignoringOtherApps: true)
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  /// Files from Finder (open with, double click, onto the Dock icon): each into a window of its own, as «Открыть с диска…».
  func application(_ application: NSApplication, open urls: [URL]) {
    for url in urls where url.isFileURL {
      var address = URLComponents(url: AppFiles.home, resolvingAgainstBaseURL: false)!
      address.queryItems = [URLQueryItem(name: "open", value: files.offer(url))]
      open(address.url!)
    }
  }

  /// ⌘Q: every window saves its last edits first (a few seconds at most).
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    let open = windows
    if open.isEmpty { return .terminateNow }
    let group = DispatchGroup()
    for window in open {
      group.enter()
      window.flush { group.leave() }
    }
    group.notify(queue: .main) { sender.reply(toApplicationShouldTerminate: true) }
    return .terminateLater
  }

  @discardableResult
  func open(_ url: URL?, configuration: WKWebViewConfiguration? = nil) -> EditorWindow {
    let window = EditorWindow(configuration: configuration ?? self.configuration, url: url)
    windows.append(window)
    window.onClose = { [weak self, weak window] in self?.windows.removeAll { $0 === window } }
    window.showWindow(nil)
    return window
  }

  @objc func newWindow(_ sender: Any?) { open(AppFiles.home) }

  @objc func checkForUpdates(_ sender: Any?) { Updater.shared.check(asked: true) }

  /// «О программе»: the version and the build (number, date, commit) — what to tell when asked «какая у тебя версия».
  @objc func about(_ sender: Any?) {
    NSApp.orderFrontStandardAboutPanel(options: [.applicationVersion: Updater.version, .version: Updater.buildLine])
  }

  /// ⌘L: a link of the site someone sent, into a window of the app (OpenLink.swift).
  @objc func openLink(_ sender: Any?) { OpenLink.ask(server: files.server) { [weak self] url in self?.open(url) } }
}

final class EditorWindow: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  let webView: WKWebView
  var onClose: (() -> Void)?
  private var downloads: [ObjectIdentifier: URL] = [:]
  /// The probe runs once, in the first window (a window it opens does not run it again).
  private static var probed = false
  private var probing = false

  init(configuration: WKWebViewConfiguration, url: URL?) {
    webView = WKWebView(frame: .zero, configuration: configuration)
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Симметрика"
    window.minSize = NSSize(width: 640, height: 480)
    window.tabbingMode = .preferred
    window.isReleasedWhenClosed = false
    super.init(window: window)
    window.delegate = self
    window.contentView = webView
    window.setFrameAutosaveName("Editor")
    if window.frame.origin == .zero { window.center() }
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = false
    webView.allowsMagnification = false
    if #available(macOS 13.3, *) { webView.isInspectable = AppDelegate.debug }
    // The window's name follows the page's (the file's name in the editor).
    titleWatch = webView.observe(\.title, options: [.new]) { [weak window] view, _ in
      if let title = view.title, !title.isEmpty { window?.title = title }
    }
    if let url { webView.load(URLRequest(url: url)) }
  }

  private var titleWatch: NSKeyValueObservation?

  required init?(coder: NSCoder) { nil }

  func windowWillClose(_ notification: Notification) { onClose?() }

  /// The editor saves its last edits and the preview (App.flushBeforeClose); 3 s at most.
  func flush(_ done: @escaping () -> Void) {
    var finished = false
    let finish = {
      if finished { return }
      finished = true
      done()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: finish)
    webView.callAsyncJavaScript("const app = window.canvasStudio; if (app && typeof app.flushBeforeClose === 'function') await app.flushBeforeClose();", arguments: [:], in: nil, in: .page) { _ in finish() }
  }

  private var closing = false

  /// «Файл → Сохранить копию / версию»: the open file's command (nothing on the files screen).
  @objc func saveCopy(_ sender: Any?) { runCommand("file.save") }
  @objc func saveVersion(_ sender: Any?) { runCommand("file.saveVersion") }
  private func runCommand(_ id: String) {
    webView.callAsyncJavaScript("const app = window.canvasStudio; return !!(app && typeof app.runCommand === 'function' && app.runCommand(id));", arguments: ["id": id], in: nil, in: .page) { result in
      if case .success(let done) = result, (done as? Bool) == true { return }
      NSSound.beep()
    }
  }

  /// ⌘W, the close button: the window closes once the editor has saved.
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if closing { return true }
    flush { [weak self] in
      self?.closing = true
      sender.close()
    }
    return false
  }

  // MARK: navigation

  /// The main frame's own addresses: the app's pages and about:blank (the presenter's window) — no data: or blob: pages.
  private static func isOwn(_ url: URL?) -> Bool { url?.scheme == AppFiles.scheme || url?.absoluteString == "about:blank" }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    // Downloads (export, «Сохранить копию») only of the editor itself — not started by a frame of other people's HTML.
    if action.shouldPerformDownload { return decisionHandler(action.targetFrame?.isMainFrame == true ? .download : .cancel) }
    // The page's own addresses, and anything inside frames (the HTML import sandbox loads from anywhere).
    if Self.isOwn(action.request.url) { return decisionHandler(.allow) }
    // Frames (the HTML import sandbox loads its page's own pictures, fonts, frames): web addresses only — never file:// or a program's scheme.
    if action.targetFrame?.isMainFrame == false { return decisionHandler([AppFiles.scheme, "about", "blob", "data", "http", "https"].contains(action.request.url?.scheme ?? "") ? .allow : .cancel) }
    // A link out of the app: to the browser.
    if let url = action.request.url, ["http", "https", "mailto", "tel"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
    decisionHandler(.cancel)
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    decisionHandler(response.canShowMIMEType ? .allow : response.isForMainFrame ? .download : .cancel)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    runProbe()
  }

  /// The page of a running probe went elsewhere: the next probe runs there (`--probe` given again), or it is said at once.
  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    guard probing else { return }
    probing = false
    if Self.stage < Self.probes.count { return }
    print("FAIL страница ушла на \(webView.url?.absoluteString ?? "?") — проверка оборвалась")
    fflush(stdout)
    NSApp.terminate(nil)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

  // MARK: downloads (export, «Сохранить как…»): a save panel, as in Safari

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
    if let dir = Drive.downloads {
      // A second file of the same name gets a number, as Safari does: the regress counts what was downloaded.
      let ext = suggestedFilename.hasSuffix(".csdoc.json") ? "csdoc.json" : (suggestedFilename as NSString).pathExtension
      let base = ext.isEmpty ? suggestedFilename : String(suggestedFilename.dropLast(ext.count + 1))
      var url = dir.appendingPathComponent(suggestedFilename)
      var n = 2
      while FileManager.default.fileExists(atPath: url.path) {
        url = dir.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
        n += 1
      }
      downloads[ObjectIdentifier(download)] = url
      return completionHandler(url)
    }
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename
    panel.canCreateDirectories = true
    let finish: (NSApplication.ModalResponse) -> Void = { result in
      guard result == .OK, let url = panel.url else { return completionHandler(nil) }
      try? FileManager.default.removeItem(at: url)
      self.downloads[ObjectIdentifier(download)] = url
      completionHandler(url)
    }
    if let window { panel.beginSheetModal(for: window, completionHandler: finish) } else { finish(panel.runModal()) }
  }

  /// A saved file is marked as downloaded, as Safari marks it: macOS asks before running it (a page's file is not trusted).
  func downloadDidFinish(_ download: WKDownload) {
    guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
    let mark = String(format: "0081;%08x;Симметрика;", Int(Date().timeIntervalSince1970))
    _ = mark.withCString { setxattr(url.path, "com.apple.quarantine", $0, strlen($0), 0, 0) }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    NSAlert(error: error).runModal()
  }

  // MARK: the page's windows and dialogs

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    guard let url = action.request.url else { return nil }
    if !Self.isOwn(url) {
      // window.open of a page out of the app: the browser, for web and mail links only (never file:// or a program's scheme).
      if ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
      return nil
    }
    // window.open of the page (a prototype, a file in a new tab): a window of the app, as a tab of this one.
    let app = NSApp.delegate as! AppDelegate
    // WebKit loads the address itself into the view returned, made with its configuration.
    let opened = app.open(nil, configuration: configuration)
    if let mine = window, let theirs = opened.window { mine.addTabbedWindow(theirs, ordered: .above) }
    return opened.webView
  }

  func webViewDidClose(_ webView: WKWebView) { window?.close() }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    sheet(alert) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Отменить")
    sheet(alert) { completionHandler($0 == .alertFirstButtonReturn) }
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    let alert = NSAlert()
    alert.messageText = prompt
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    field.stringValue = defaultText ?? ""
    alert.accessoryView = field
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Отменить")
    alert.window.initialFirstResponder = field
    sheet(alert) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
  }

  private func sheet(_ alert: NSAlert, _ done: @escaping (NSApplication.ModalResponse) -> Void) {
    if let window { alert.beginSheetModal(for: window, completionHandler: done) } else { done(alert.runModal()) }
  }

  /// <input type="file">: the open panel of macOS.
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    if Drive.enabled, let files = Drive.nextOpen {
      Drive.nextOpen = nil
      return completionHandler(files)
    }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.canChooseFiles = true
    let finish: (NSApplication.ModalResponse) -> Void = { completionHandler($0 == .OK ? panel.urls : nil) }
    if let window { panel.beginSheetModal(for: window, completionHandler: finish) } else { finish(panel.runModal()) }
  }

  // MARK: --probe

  /// The scripts of `--probe`, in order: each runs on the page the previous one left for (several pages of one flow).
  private static let probes: [String] = {
    let args = CommandLine.arguments
    return args.indices.filter { args[$0] == "--probe" && $0 + 1 < args.count }.map { args[$0 + 1] }
  }()
  private static var stage = 0
  /// The window the flow runs in: a window it opens does not take its next page.
  private static weak var owner: EditorWindow?

  private func runProbe() {
    let args = CommandLine.arguments
    guard (Self.stage == 0 ? !Self.probed : Self.owner === self), !probing, Self.stage < Self.probes.count, let source = try? String(contentsOfFile: Self.probes[Self.stage], encoding: .utf8) else { return }
    Self.stage += 1
    Self.probed = true
    Self.owner = self
    probing = true
    webView.callAsyncJavaScript(source, arguments: [:], in: nil, in: .page) { result in
      self.probing = false
      switch result {
      case .success(let value): print(String(describing: value))
      case .failure(let error): print("probe error: \(error)")
      }
      fflush(stdout)
      // A flow of several pages: the next script waits for the page this one opens.
      if Self.stage < Self.probes.count { return }
      guard let at = args.firstIndex(of: "--snapshot"), at + 1 < args.count else { return NSApp.terminate(nil) }
      self.webView.takeSnapshot(with: nil) { image, _ in
        if let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
          try? png.write(to: URL(fileURLWithPath: args[at + 1]))
        }
        NSApp.terminate(nil)
      }
    }
  }
}

enum Menu {
  static func build() -> NSMenu {
    let main = NSMenu()
    let name = "Симметрика"

    let app = NSMenu(title: name)
    app.addItem(withTitle: "О программе «\(name)»", action: #selector(AppDelegate.about(_:)), keyEquivalent: "")
    app.addItem(withTitle: "Проверить обновления…", action: #selector(AppDelegate.checkForUpdates(_:)), keyEquivalent: "")
    app.addItem(.separator())
    let services = NSMenu(title: "Службы")
    app.addItem(withTitle: "Службы", action: nil, keyEquivalent: "").submenu = services
    NSApp.servicesMenu = services
    app.addItem(.separator())
    app.addItem(withTitle: "Скрыть «\(name)»", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(withTitle: "Скрыть остальные", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h").keyEquivalentModifierMask = [.command, .option]
    app.addItem(withTitle: "Показать все", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(withTitle: "Завершить «\(name)»", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    main.addItem(withTitle: name, action: nil, keyEquivalent: "").submenu = app

    let file = NSMenu(title: "Файл")
    file.addItem(withTitle: "Новое окно", action: #selector(AppDelegate.newWindow(_:)), keyEquivalent: "n").keyEquivalentModifierMask = [.command, .shift]
    file.addItem(withTitle: "Открыть ссылку…", action: #selector(AppDelegate.openLink(_:)), keyEquivalent: "l")
    file.addItem(.separator())
    // As in Figma (6 Nov): the file saves itself; these are the copy on the disk and a named version. The page takes
    // ⌘S/⌥⌘S first (the editor's own keys), so an item runs only from the menu itself: once, not twice.
    file.addItem(withTitle: "Сохранить копию файла…", action: #selector(EditorWindow.saveCopy(_:)), keyEquivalent: "s")
    file.addItem(withTitle: "Сохранить версию в истории…", action: #selector(EditorWindow.saveVersion(_:)), keyEquivalent: "s").keyEquivalentModifierMask = [.command, .option]
    file.addItem(.separator())
    file.addItem(withTitle: "Закрыть окно", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    main.addItem(withTitle: "Файл", action: nil, keyEquivalent: "").submenu = file

    // Without these items text fields of the page lose ⌘C/⌘V/⌘X/⌘A. ⌘Z goes to the page first (the editor's own undo).
    let edit = NSMenu(title: "Правка")
    edit.addItem(withTitle: "Отменить", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "Повторить", action: Selector(("redo:")), keyEquivalent: "Z")
    edit.addItem(.separator())
    edit.addItem(withTitle: "Вырезать", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Скопировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Вставить", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Выбрать все", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    main.addItem(withTitle: "Правка", action: nil, keyEquivalent: "").submenu = edit

    let window = NSMenu(title: "Окно")
    window.addItem(withTitle: "Свернуть", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    window.addItem(withTitle: "Масштаб", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    window.addItem(withTitle: "Во весь экран", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f").keyEquivalentModifierMask = [.command, .control]
    main.addItem(withTitle: "Окно", action: nil, keyEquivalent: "").submenu = window
    NSApp.windowsMenu = window
    return main
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
