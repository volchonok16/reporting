// The app and Simmetrika's server (stage 2 of docs/ROADMAP.md): the page asks
// simmetrika://app/api/… as on the site, and the app passes each request on to
// the server — with the sign-in cookie it keeps itself (URLSession), with `X-CS`
// and without the page's Origin, so to the server the app is one more client of
// its own and nothing there changes. Co-editing (WebSocket /api/live/…) goes
// through the bridge below: the page's socket (editor/mac-bridge.ts) is opened
// by the app with the same cookie.
//
// The server: `--server <url>` on the command line, else the `server` default
// (`defaults write online.simmetrika.app server https://…`), else the one the app
// was built with (SimmetrikaServer of Info.plist: build-macos.mjs --server). None —
// the app works with its own files only, /api answers 404 as before.

import Foundation
import WebKit

final class ServerLink: NSObject {
  let base: URL
  let session: URLSession

  /// The server set for this app, if any.
  static func configured() -> ServerLink? {
    let args = CommandLine.arguments
    let given = args.firstIndex(of: "--server").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
      ?? UserDefaults.standard.string(forKey: "server")
      ?? Bundle.main.object(forInfoDictionaryKey: "SimmetrikaServer") as? String
    guard let text = given, let url = URL(string: text), isSafe(url) else { return nil }
    return ServerLink(base: url)
  }

  /// https, or http to this very Mac (a server for development): the sign-in never travels unencrypted.
  static func isSafe(_ url: URL) -> Bool {
    if url.scheme == "https", url.host?.isEmpty == false { return true }
    return url.scheme == "http" && ["127.0.0.1", "localhost", "::1"].contains(url.host ?? "")
  }

  init(base: URL) {
    self.base = base
    // The sign-in lives in the app's own cookie storage, kept across launches (per server address).
    let config = URLSessionConfiguration.default
    config.httpCookieAcceptPolicy = .always
    config.httpShouldSetCookies = true
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.timeoutIntervalForRequest = 30
    config.timeoutIntervalForResource = 600
    session = URLSession(configuration: config)
    super.init()
  }

  /// Headers of the page that go on to the server; the rest (Origin, Referer, cookies of WebKit) stay.
  private static let passed = ["content-type", "x-cs", "x-cs-link", "x-cs-guest", "accept", "if-none-match", "if-match"]

  /// One request of the page to the server: its answer as it is, or nil — no answer (offline: the page treats it so).
  func forward(_ request: URLRequest, done: @escaping (HTTPURLResponse?, Data?) -> Void) {
    guard let url = request.url, var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return done(nil, nil) }
    let page = URLComponents(url: url, resolvingAgainstBaseURL: false)
    parts.path = (base.path == "/" ? "" : base.path) + url.path
    parts.percentEncodedQuery = page?.percentEncodedQuery
    guard let target = parts.url else { return done(nil, nil) }
    var out = URLRequest(url: target)
    out.httpMethod = request.httpMethod ?? "GET"
    for (key, value) in request.allHTTPHeaderFields ?? [:] where Self.passed.contains(key.lowercased()) {
      out.setValue(value, forHTTPHeaderField: key)
    }
    out.httpBody = request.httpBody ?? request.httpBodyStream.map(Self.read)
    session.dataTask(with: out) { data, response, error in
      guard error == nil, let http = response as? HTTPURLResponse else { return done(nil, nil) }
      done(http, data ?? Data())
    }.resume()
  }

  private static func read(_ stream: InputStream) -> Data {
    var data = Data()
    stream.open()
    defer { stream.close() }
    var buffer = [UInt8](repeating: 0, count: 64 * 1024)
    while stream.hasBytesAvailable {
      let n = stream.read(&buffer, maxLength: buffer.count)
      if n <= 0 { break }
      data.append(buffer, count: n)
    }
    return data
  }

  /// ws(s)://server/<path?query> for a socket of the page.
  func socketURL(_ path: String) -> URL? {
    guard var parts = URLComponents(url: base, resolvingAgainstBaseURL: false), let page = URLComponents(string: path) else { return nil }
    parts.scheme = base.scheme == "https" ? "wss" : "ws"
    parts.path = (base.path == "/" ? "" : base.path) + page.path
    parts.percentEncodedQuery = page.percentEncodedQuery
    return parts.url
  }
}

/// The page's WebSockets to the server (editor/mac-bridge.ts ↔ here): `csSocket` messages open, send and close;
/// the app answers by `window.__csSocket(id, kind, data)` — 'open', 'message', 'close'.
final class SocketBridge: NSObject, WKScriptMessageHandler {
  private let link: ServerLink
  private var sockets: [Int: (task: URLSessionWebSocketTask, view: WKWebView)] = [:]

  init(link: ServerLink) {
    self.link = link
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    // Script message handlers are there in every frame: only the editor itself opens sockets with the sign-in.
    guard AppFiles.fromOwnPage(message), let body = message.body as? [String: Any], let op = body["op"] as? String, let id = (body["id"] as? NSNumber)?.intValue else { return }
    switch op {
    case "open":
      guard let view = message.webView, let path = body["path"] as? String, path.hasPrefix("/api/live/"), let url = link.socketURL(path) else { return }
      let task = link.session.webSocketTask(with: url)
      sockets[id] = (task, view)
      task.resume()
      // URLSession tells of the opening only to a delegate: the first ping answered is the same news.
      task.sendPing { [weak self] error in
        DispatchQueue.main.async {
          if error != nil { self?.closed(id) } else { self?.tell(id, "open", nil) }
        }
      }
      receive(id, task)
    case "send":
      guard let socket = sockets[id], let text = body["data"] as? String else { return }
      socket.task.send(.string(text)) { [weak self] error in
        if error != nil { DispatchQueue.main.async { self?.closed(id) } }
      }
    case "close":
      sockets.removeValue(forKey: id)?.task.cancel(with: .normalClosure, reason: nil)
    default:
      break
    }
  }

  private func receive(_ id: Int, _ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      DispatchQueue.main.async {
        guard let self, self.sockets[id]?.task === task else { return }
        switch result {
        case .success(.string(let text)):
          self.tell(id, "message", text)
          self.receive(id, task)
        case .success(.data(let data)):
          self.tell(id, "message", String(decoding: data, as: UTF8.self))
          self.receive(id, task)
        case .success:
          self.receive(id, task)
        case .failure:
          self.closed(id)
        }
      }
    }
  }

  private func closed(_ id: Int) {
    guard sockets[id] != nil else { return }
    tell(id, "close", nil)
    sockets.removeValue(forKey: id)?.task.cancel()
  }

  private func tell(_ id: Int, _ kind: String, _ data: String?) {
    guard let view = sockets[id]?.view else { return }
    view.callAsyncJavaScript("window.__csSocket && window.__csSocket(id, kind, data)", arguments: ["id": id, "kind": kind, "data": data ?? NSNull()], in: nil, in: .page, completionHandler: nil)
  }
}
