// «Файл → Открыть ссылку…» (⌘L): a link to a file or a prototype someone sent
// (https://<the site>/?file=…&t=…, ?present=…) opens in the app, not in the
// browser. Until the app is signed by Apple and the site vouches for it
// (Universal Links, docs/ROADMAP.md), macOS hands such links to the browser.

import Cocoa

enum OpenLink {
  /// The app's address for a link of the site, or why it cannot open here.
  static func address(of text: String, server: ServerLink?) -> Result<URL, LinkError> {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let link = URLComponents(string: trimmed), let scheme = link.scheme, ["http", "https", AppFiles.scheme].contains(scheme) else { return .failure(.notALink) }
    let query = link.queryItems ?? []
    guard query.contains(where: { ($0.name == "file" || $0.name == "present") && !($0.value ?? "").isEmpty }) else { return .failure(.notAFile) }
    if scheme != AppFiles.scheme {
      guard let server else { return .failure(.noServer) }
      // Files live on one server: a link of another one names files this app cannot see.
      guard link.host?.lowercased() == server.base.host?.lowercased(), (link.port ?? defaultPort(scheme)) == (server.base.port ?? defaultPort(server.base.scheme ?? "")) else {
        return .failure(.otherServer(link.host ?? "?", server.base.host ?? "?"))
      }
    }
    var address = URLComponents(url: AppFiles.home, resolvingAgainstBaseURL: false)!
    address.queryItems = query
    return address.url.map { .success($0) } ?? .failure(.notALink)
  }

  private static func defaultPort(_ scheme: String) -> Int { scheme == "https" ? 443 : 80 }

  enum LinkError: Error {
    case notALink, notAFile, noServer
    case otherServer(String, String)

    var text: String {
      switch self {
      case .notALink: return "Это не ссылка. Вставьте адрес целиком, начиная с https://"
      case .notAFile: return "В ссылке нет файла. Нужна ссылка вида https://…/?file=… — её дают кнопка «Поделиться» и «Копировать ссылку»."
      case .noServer: return "Приложение не подключено к серверу Симметрики: файлы по ссылкам откроются, когда подключение будет настроено. Пока ссылку можно открыть в браузере."
      case .otherServer(let link, let mine): return "Ссылка ведёт на \(link), а приложение работает с \(mine). Откройте её в браузере."
      }
    }
  }

  /// A link of the site on the clipboard, to offer at once.
  static func fromClipboard() -> String {
    let text = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return text.count < 2048 && text.range(of: "^https?://\\S+[?&](file|present)=", options: .regularExpression) != nil ? text : ""
  }

  /// The window asking for the link, as a sheet of the window in front.
  static func ask(server: ServerLink?, open: @escaping (URL) -> Void) {
    let alert = NSAlert()
    alert.messageText = "Открыть ссылку"
    alert.informativeText = "Вставьте ссылку на файл или прототип Симметрики — он откроется в приложении."
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 360, height: 24))
    field.placeholderString = "https://…/?file=…"
    field.stringValue = fromClipboard()
    alert.accessoryView = field
    alert.addButton(withTitle: "Открыть")
    alert.addButton(withTitle: "Отменить")
    alert.window.initialFirstResponder = field
    let done = { (response: NSApplication.ModalResponse) in
      guard response == .alertFirstButtonReturn else { return }
      switch address(of: field.stringValue, server: server) {
      case .success(let url): open(url)
      case .failure(let error):
        let sorry = NSAlert()
        sorry.messageText = "Ссылка не открылась"
        sorry.informativeText = error.text
        sorry.runModal()
      }
    }
    if let window = NSApp.keyWindow { alert.beginSheetModal(for: window, completionHandler: done) } else { done(alert.runModal()) }
  }
}
