import AppKit
import Foundation

let args = CommandLine.arguments
func argument(_ flag: String) -> String? {
  guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
  return args[i + 1]
}
if args.contains(
  where: [
    "--verify-update", "--hardware", "--guard", "--status", "--install", "--set", "--material",
    "--tab-style", "--auto-apply", "--restore", "--uninstall",
  ].contains)
{
  do {
    if args.contains("--hardware") {
      let hw = HardwareProfile.current()
      let payload: [String: Any] = [
        "cpuBrand": hw.cpuBrand,
        "memoryGB": hw.memoryGB,
        "cores": hw.cores,
        "hwAV1": hw.hwAV1,
        "hwHEVC": hw.hwHEVC,
        "hwVP9": hw.hwVP9,
        "tier": hw.tier,
        "summary": hw.summary,
        "preferences": hw.preferences(),
      ]
      let json = try JSONSerialization.data(
        withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])
      print(String(decoding: json, as: UTF8.self))
      exit(0)
    }
    if let path = argument("--verify-update") {
      guard
        let key = Data(
          base64Encoded: text(
            Bundle.main.resourceURL!.appendingPathComponent("update-public-key.txt")
          ).trimmingCharacters(in: .whitespacesAndNewlines)), !key.isEmpty
      else { throw UGError(message: "Ключ проверки обновлений не настроен.") }
      let update = try Updates.verify(Data(contentsOf: URL(fileURLWithPath: path)), key: key)
      print(String(decoding: try JSONEncoder().encode(update), as: UTF8.self))
      exit(0)
    }
    let backend = try Backend(
      base: argument("--base").map { URL(fileURLWithPath: $0) },
      profile: argument("--profile").map { URL(fileURLWithPath: $0) },
      zen: argument("--zen").map { URL(fileURLWithPath: $0) })
    if args.contains("--install") {
      try backend.install()
      if args.contains("--install-guard") { try backend.installGuard() }
    }
    if args.contains("--set") || args.contains("--auto-apply") || args.contains("--material")
      || args.contains("--tab-style")
    {
      var s = backend.preferences()
      if let value = argument("--set") {
        guard let n = Int(value), (0...100).contains(n) else {
          throw UGError(message: "Прозрачность должна быть от 0 до 100")
        }
        s.transparency = n
      }
      if let mat = argument("--material") {
        guard let m = Int(mat), (0...6).contains(m) else {
          throw UGError(message: "Материал окна должен быть от 0 до 6")
        }
        s.windowMaterial = m
      }
      if let style = argument("--tab-style") {
        guard ["glass", "clean", "card"].contains(style) else {
          throw UGError(message: "Стиль вкладки должен быть glass, clean или card")
        }
        s.tabStyle = style
      }
      if let mode = argument("--appearance") { s.appearance = mode }
      if let on = argument("--enabled") { s.enabled = on == "true" }
      if let auto = argument("--auto-apply") { s.autoApply = auto == "true" }
      try backend.savePreferences(s)
    }
    if args.contains("--restore") { try backend.restoreLast() }
    if args.contains("--uninstall") { try backend.uninstall() }
    let r = try args.contains("--guard") ? backend.guardOnce() : backend.report()
    print(String(decoding: try JSONEncoder().encode(r), as: UTF8.self))
    if args.contains("--guard"), argument("--base") == nil,
      r.status == "blocked" || r.status == "permission"
        || (r.status == "repaired" && backend.isZenRunning)
    {
      let marker = backend.base.appendingPathComponent("conflict-notified.json")
      let old = try? readJSON(Report.self, marker)
      if old?.message != r.message {
        try writeJSON(r, marker)
        _ = try? runProcess(
          "/usr/bin/open", ["-a", Bundle.main.bundleURL.path, "--args", "--show-status"])
      }
    }
  } catch {
    fputs("\(error.localizedDescription)\n", stderr)
    exit(1)
  }
} else {
  ZenCompanionApp.main()
}
