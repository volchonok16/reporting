// Regress of the app (`--drive`, with `--probe <file.js>`): the page's script
// moves the mouse and presses keys through macOS itself — NSEvents sent into the
// app as the trackpad and keyboard send them, through the menu's key
// equivalents and AppKit, as a person would — and takes pictures of the window.
// Only with `--drive` on the command line: the ordinary app has no such handler.
//
// From the page: `await window.webkit.messageHandlers.drive.postMessage({ op, … })`
//   { op: 'move' | 'down' | 'up' | 'click' | 'right', x, y, mods?, count? }   CSS px of the page
//   { op: 'drag', x, y, x2, y2, steps?, mods? }
//   { op: 'scroll', x, y, dx, dy, mods? }
//   { op: 'key', key, mods? }      key: a letter or digit, 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', arrows
//   { op: 'type', text }           letters as keyDown/keyUp, one by one
//   { op: 'snap', x?, y?, w?, h?, file? } → { hash, w, h }  (file: also saved as PNG)
//   { op: 'openFiles', paths }     what the next open panel answers
//   { op: 'pasteboard', text? , image? (PNG path) } / { op: 'readPasteboard' } → { types, text }
//   { op: 'checkUpdate' } → { current, available } · { op: 'installUpdate', relaunch? } — the update, without its windows
//   { op: 'openLink', text } → the app's address it opened, or 'error: …' (what «Открыть ссылку…» answers)
//   { op: 'menu', path: ['Файл', 'Сохранить копию файла…'] } → the item enabled and chosen (as a click in the menu bar)
//   { op: 'windows' } → titles of the app's windows; { op: 'log', text } — a line to stdout at once
// mods: any of 'cmd', 'shift', 'alt', 'ctrl'. Downloads go to `--downloads <dir>` without a panel.

import Cocoa
import CryptoKit
import WebKit

final class Drive: NSObject, WKScriptMessageHandlerWithReply {
  static var enabled: Bool { CommandLine.arguments.contains("--drive") }
  static var downloads: URL? {
    let args = CommandLine.arguments
    return args.firstIndex(of: "--downloads").flatMap { $0 + 1 < args.count ? URL(fileURLWithPath: args[$0 + 1], isDirectory: true) : nil }
  }
  /// What the next open panel of the page answers (set by `openFiles`).
  static var nextOpen: [URL]?

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    guard AppFiles.fromOwnPage(message), let body = message.body as? [String: Any], let op = body["op"] as? String, let webView = message.webView, let window = webView.window else {
      return replyHandler(nil, "drive: bad message")
    }
    let num = { (k: String) -> CGFloat in CGFloat((body[k] as? NSNumber)?.doubleValue ?? 0) }
    let mods = Self.flags(body["mods"] as? [String] ?? [])
    // A point of the page (CSS px, from its top left) in the window (from its bottom left).
    let point = { (x: CGFloat, y: CGFloat) -> NSPoint in webView.convert(NSPoint(x: x, y: y), to: nil) }
    window.makeKeyAndOrderFront(nil)
    if window.firstResponder !== webView { window.makeFirstResponder(webView) }
    let settle = { (value: Any?) in DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { replyHandler(value, nil) } }

    switch op {
    case "move":
      mouse(.mouseMoved, point(num("x"), num("y")), mods, window)
      settle(true)
    case "down", "up", "click", "right":
      let at = point(num("x"), num("y"))
      let count = max(1, Int(num("count")))
      mouse(.mouseMoved, at, mods, window)
      if op == "right" {
        mouse(.rightMouseDown, at, mods, window)
        mouse(.rightMouseUp, at, mods, window)
      } else {
        for n in 1...(op == "click" ? count : 1) {
          if op != "up" { mouse(.leftMouseDown, at, mods, window, clicks: n) }
          if op != "down" { mouse(.leftMouseUp, at, mods, window, clicks: n) }
        }
      }
      settle(true)
    case "drag":
      let from = point(num("x"), num("y"))
      let to = point(num("x2"), num("y2"))
      let steps = max(2, Int(num("steps") == 0 ? 12 : num("steps")))
      mouse(.mouseMoved, from, mods, window)
      mouse(.leftMouseDown, from, mods, window)
      var i = 1
      // As a hand moves: one step a frame, not all at once.
      func step() {
        let t = CGFloat(i) / CGFloat(steps)
        mouse(.leftMouseDragged, NSPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t), mods, window)
        i += 1
        if i <= steps { DispatchQueue.main.asyncAfter(deadline: .now() + 0.016, execute: step) } else {
          mouse(.leftMouseUp, to, mods, window)
          settle(true)
        }
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.016, execute: step)
    case "scroll":
      let at = point(num("x"), num("y"))
      mouse(.mouseMoved, at, mods, window)
      guard let cg = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(-num("dy")), wheel2: Int32(-num("dx")), wheel3: 0) else { return replyHandler(nil, "drive: no scroll event") }
      // A wheel event made here has no window: its point is taken as the window's own, and it goes
      // straight to the view under it — as AppKit hands the trackpad's to the web view.
      cg.location = CGPoint(x: at.x, y: (NSScreen.screens.first?.frame.height ?? 0) - at.y)
      cg.flags = CGEventFlags(rawValue: UInt64(mods.rawValue))
      guard let event = NSEvent(cgEvent: cg) else { return replyHandler(nil, "drive: no scroll event") }
      (window.contentView?.hitTest(at) ?? webView).scrollWheel(with: event)
      settle(true)
    case "key":
      guard let name = body["key"] as? String, press(name, mods, window) else { return replyHandler(nil, "drive: unknown key") }
      settle(true)
    case "type":
      for ch in (body["text"] as? String ?? "") {
        let s = String(ch)
        for type in [NSEvent.EventType.keyDown, .keyUp] {
          if let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: s != s.lowercased() ? .shift : [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: s, charactersIgnoringModifiers: s, isARepeat: false, keyCode: Self.code(of: s)) {
            NSApp.sendEvent(e)
          }
        }
      }
      settle(true)
    case "snap":
      let config = WKSnapshotConfiguration()
      if body["w"] != nil { config.rect = CGRect(x: num("x"), y: num("y"), width: num("w"), height: num("h")) }
      webView.takeSnapshot(with: config) { image, error in
        guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else {
          return replyHandler(nil, "drive: snapshot \(String(describing: error))")
        }
        if let file = body["file"] as? String { try? png.write(to: URL(fileURLWithPath: file)) }
        // The hash of the pixels, not of the PNG (its bytes may differ for the same picture).
        let pixels = rep.bitmapData.map { Data(bytes: $0, count: rep.bytesPerRow * rep.pixelsHigh) } ?? png
        let hash = SHA256.hash(data: pixels).prefix(8).map { String(format: "%02x", $0) }.joined()
        replyHandler(["hash": hash, "w": rep.pixelsWide, "h": rep.pixelsHigh], nil)
      }
    case "openFiles":
      Self.nextOpen = (body["paths"] as? [String] ?? []).map { URL(fileURLWithPath: $0) }
      replyHandler(true, nil)
    case "pasteboard":
      let board = NSPasteboard.general
      board.clearContents()
      if let text = body["text"] as? String { board.setString(text, forType: .string) }
      if let path = body["image"] as? String, let data = try? Data(contentsOf: URL(fileURLWithPath: path)) { board.setData(data, forType: .png) }
      replyHandler(true, nil)
    case "readPasteboard":
      let board = NSPasteboard.general
      replyHandler(["types": (board.types ?? []).map(\.rawValue), "text": board.string(forType: .string) ?? ""], nil)
    case "snapWindow":
      // A picture of another window of the app (the n-th visible one) — what a flow opened there.
      let views = NSApp.windows.filter(\.isVisible).compactMap { $0.contentView as? WKWebView }
      let n = Int(num("n"))
      guard n < views.count, let file = body["file"] as? String else { return replyHandler(nil, "drive: no window \(n)") }
      views[n].takeSnapshot(with: nil) { image, _ in
        if let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: file)) }
        replyHandler(views[n].url?.absoluteString ?? "", nil)
      }
    case "checkUpdate":
      // What «Проверить обновления…» finds, without its windows.
      Updater.shared.newer { result in
        switch result {
        case .success(let feed): replyHandler(["current": Updater.build, "available": feed?.build ?? 0], nil)
        case .failure(let f): replyHandler("error: " + f.text, nil)
        }
      }
    case "installUpdate":
      // «Обновить и перезапустить» without its question: the newest build put in place (and the app started again unless relaunch: false).
      Updater.shared.newer { result in
        // A forged description is refused here already (its signature is checked before anything else): say why.
        if case .failure(let f) = result { return replyHandler("error: " + f.text, nil) }
        guard case .success(let feed?) = result else { return replyHandler("error: нет обновления", nil) }
        Updater.shared.install(feed, relaunch: (body["relaunch"] as? Bool) ?? true) { f in replyHandler("error: " + f.text, nil) }
      }
    case "sheet":
      replyHandler(NSApp.windows.contains { $0.attachedSheet != nil }, nil)
    case "openLink":
      // «Открыть ссылку…» without its window: what the app does with the text typed there.
      let app = NSApp.delegate as! AppDelegate
      switch OpenLink.address(of: body["text"] as? String ?? "", server: app.files.server) {
      case .success(let url):
        app.open(url)
        replyHandler(url.absoluteString, nil)
      case .failure(let error): replyHandler("error: " + error.text, nil)
      }
    case "menu":
      // The item through its menu, as the menu bar does after a click: validation first, then its action.
      let path = body["path"] as? [String] ?? []
      var menu = NSApp.mainMenu
      var item: NSMenuItem?
      for title in path {
        item = menu?.items.first { $0.title == title }
        if item?.hasSubmenu == true, title != path.last { menu = item?.submenu }
      }
      guard let item, let owner = item.menu, let index = Optional(owner.index(of: item)), index >= 0 else { return replyHandler("error: нет пункта", nil) }
      owner.update()
      guard item.isEnabled else { return replyHandler("error: пункт выключен", nil) }
      owner.performActionForItem(at: index)
      settle(true)
    case "log":
      print("INFO \(body["text"] as? String ?? "")")
      fflush(stdout)
      replyHandler(true, nil)
    case "windows":
      replyHandler(NSApp.windows.filter(\.isVisible).map(\.title), nil)
    default:
      replyHandler(nil, "drive: unknown op \(op)")
    }
  }

  private func mouse(_ type: NSEvent.EventType, _ at: NSPoint, _ mods: NSEvent.ModifierFlags, _ window: NSWindow, clicks: Int = 1) {
    let pressure: Float = type == .leftMouseDown || type == .leftMouseDragged || type == .rightMouseDown ? 1 : 0
    if let e = NSEvent.mouseEvent(with: type, location: at, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: pressure) {
      NSApp.sendEvent(e)
    }
  }

  private func press(_ name: String, _ mods: NSEvent.ModifierFlags, _ window: NSWindow) -> Bool {
    let special: [String: (UInt16, String)] = [
      "Enter": (36, "\r"), "Escape": (53, "\u{1b}"), "Tab": (48, "\t"), "Backspace": (51, "\u{7f}"), "Delete": (117, "\u{f728}"),
      "ArrowLeft": (123, "\u{f702}"), "ArrowRight": (124, "\u{f703}"), "ArrowDown": (125, "\u{f701}"), "ArrowUp": (126, "\u{f700}"), " ": (49, " "),
    ]
    let code: UInt16
    let chars: String
    if let s = special[name] { (code, chars) = s } else if let c = Self.keyCodes[name.lowercased()] { (code, chars) = (c, name) } else { return false }
    let plain = mods.contains(.shift) ? chars.uppercased() : chars.lowercased()
    var arrowFlags = mods
    if code >= 123 && code <= 126 { arrowFlags.formUnion([.numericPad, .function]) }
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      if let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: arrowFlags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: mods.contains(.command) ? chars.lowercased() : plain, charactersIgnoringModifiers: chars.lowercased(), isARepeat: false, keyCode: code) {
        NSApp.sendEvent(e)
      }
    }
    return true
  }

  static func flags(_ names: [String]) -> NSEvent.ModifierFlags {
    var f: NSEvent.ModifierFlags = []
    for n in names {
      switch n {
      case "cmd": f.insert(.command)
      case "shift": f.insert(.shift)
      case "alt": f.insert(.option)
      case "ctrl": f.insert(.control)
      default: break
      }
    }
    return f
  }

  /// The key a letter is on: Latin by the US layout, Cyrillic by the Russian (ЙЦУКЕН) — as a keyboard sends it.
  static func code(of s: String) -> UInt16 {
    let lower = s.lowercased()
    if s == "\n" { return 36 }
    if let c = keyCodes[lower] { return c }
    let ru = Array("йцукенгшщзхъфывапролджэячсмитьбюё"), us = Array("qwertyuiop[]asdfghjkl;'zxcvbnm,.`")
    if let ch = lower.first, let i = ru.firstIndex(of: ch) { return keyCodes[String(us[i])] ?? 0 }
    return 0
  }

  /// US layout key codes: a key press as the keyboard sends it (shortcuts by key, whatever the layout).
  static let keyCodes: [String: UInt16] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
    "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
    "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44,
    "n": 45, "m": 46, ".": 47, "`": 50, " ": 49,
  ]
}

private extension NSPoint {
  /// A point of AppKit's screen space (from the bottom) in Quartz's (from the top).
  func flipped(on screen: NSScreen?) -> CGPoint {
    let height = (NSScreen.screens.first ?? screen)?.frame.height ?? 0
    return CGPoint(x: x, y: height - y)
  }
}
