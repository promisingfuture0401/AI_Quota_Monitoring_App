import Foundation
import AppKit
import ApplicationServices

let arguments = CommandLine.arguments
guard arguments.count == 2, let provider = arguments.last, ["codex", "doubao", "deepseek"].contains(provider) else {
    FileHandle.standardError.write("用法: local-app-sync <codex|doubao|deepseek>\n".data(using: .utf8)!)
    exit(2)
}

// Accessibility permission is requested by the Electron host before this helper starts.

let bundleIds = ["codex": "com.openai.codex", "doubao": "com.bot.pc.doubao", "deepseek": "com.deepseek.dsh"]
guard let bundleId = bundleIds[provider] else { exit(2) }

var runningApp = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first
if runningApp == nil {
    NSWorkspace.shared.launchApplication(withBundleIdentifier: bundleId, options: [.async], additionalEventParamDescriptor: nil, launchIdentifier: nil)
}
let launchDeadline = Date().addingTimeInterval(12)
while runningApp == nil && Date() < launchDeadline {
    Thread.sleep(forTimeInterval: 0.5)
    runningApp = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first
}
guard let targetApp = runningApp else {
    FileHandle.standardError.write("未能启动对应的本机 App，请先手动打开后重试。\n".data(using: .utf8)!)
    exit(4)
}
targetApp.activate(options: [.activateIgnoringOtherApps])
Thread.sleep(forTimeInterval: 1.0)

let axApp = AXUIElementCreateApplication(targetApp.processIdentifier)
var visitedNodes = 0

func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value as AnyObject?
}

func role(_ element: AXUIElement) -> String {
    return attribute(element, kAXRoleAttribute) as? String ?? ""
}

func elementText(_ element: AXUIElement) -> String {
    var parts: [String] = []
    for key in [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute] {
        if let text = attribute(element, key) as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            parts.append(text.trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }
    return parts.joined(separator: " ")
}

func children(_ element: AXUIElement) -> [AXUIElement] {
    if let items = attribute(element, kAXChildrenAttribute) as? [AXUIElement] { return items }
    if let items = attribute(element, kAXVisibleChildrenAttribute) as? [AXUIElement] { return items }
    return []
}

func walk(_ element: AXUIElement, depth: Int = 0) -> [AXUIElement] {
    if depth > 70 || visitedNodes > 24000 { return [] }
    visitedNodes += 1
    var result = [element]
    for child in children(element) { result.append(contentsOf: walk(child, depth: depth + 1)) }
    return result
}

func allElements() -> [AXUIElement] {
    visitedNodes = 0
    let windows = attribute(axApp, kAXWindowsAttribute) as? [AXUIElement] ?? []
    if windows.isEmpty { return walk(axApp) }
    var result: [AXUIElement] = []
    for window in windows { result.append(contentsOf: walk(window)) }
    return result
}

func findControl(_ predicate: (String, String) -> Bool) -> AXUIElement? {
    let actionable: Set<String> = [kAXButtonRole, kAXPopUpButtonRole, kAXMenuItemRole, "AXLink"]
    return allElements().first { element in
        actionable.contains(role(element)) && predicate(role(element), elementText(element))
    }
}

func press(_ element: AXUIElement) {
    AXUIElementPerformAction(element, kAXPressAction as CFString)
}

func clickWithMouse(_ element: AXUIElement) {
    guard let positionValue = attribute(element, kAXPositionAttribute),
          let sizeValue = attribute(element, kAXSizeAttribute) else { return }
    let axPosition = positionValue as! AXValue
    let axSize = sizeValue as! AXValue
    var position = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(axPosition, .cgPoint, &position), AXValueGetValue(axSize, .cgSize, &size) else { return }
    let point = CGPoint(x: position.x + size.width / 2, y: position.y + size.height / 2)
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.15)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.08)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func openDoubaoAccountWithShortcut() {
    let source = CGEventSource(stateID: .hidSystemState)
    let down = CGEvent(keyboardEventSource: source, virtualKey: 43, keyDown: true)
    let up = CGEvent(keyboardEventSource: source, virtualKey: 43, keyDown: false)
    down?.flags = [.maskCommand, .maskShift]
    up?.flags = [.maskCommand, .maskShift]
    down?.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.08)
    up?.post(tap: .cghidEventTap)
}

func doubaoUsageItem(in elements: [AXUIElement]) -> AXUIElement? {
    return elements.first { element in
        role(element) == kAXMenuItemRole && elementText(element).range(
            of: #"^(?:可用额度\s*[:：]?\s*[\d,]+|近\s*7\s*天额度消耗\s*\d+(?:\.\d+)?\s*%)$"#, options: .regularExpression
        ) != nil
    }
}

// The management screen is an embedded document. Its static text keeps each
// quantity and timestamp next to its heading, even when both quotas are equal.
func doubaoDetailLines(in elements: [AXUIElement]) -> [String]? {
    guard let document = elements.first(where: { element in
        guard role(element) == "AXWebArea", let url = attribute(element, kAXURLAttribute) as? URL else { return false }
        return url.host == "www.doubao.com" && url.path == "/member/quota-management"
    }) else { return nil }
    visitedNodes = 0
    let rows = walk(document).filter { role($0) == kAXStaticTextRole }.map(elementText)
    if let index = rows.firstIndex(where: { $0.hasPrefix("可用额度") }) {
        let balances = rows[index...].prefix { !["查看全部", "升级至加强套餐", "购买创作额度包", "额度消耗明细", "订阅记录"].contains($0) }
        guard balances.contains(where: { $0.contains("到期") }) && balances.contains(where: { $0.contains("已用") || $0.contains("剩余") }) else { return [] }
        return Array(balances)
    }
    guard let start = rows.firstIndex(where: { $0 == "活动赠送额度" || $0.range(of: #"^近\s*7\s*天$"#, options: .regularExpression) != nil }) else { return [] }
    let cards = rows[start...].prefix { !["额度不够用？立即升级", "额度消耗明细", "额度重置", "当前权益", "订阅记录"].contains($0) }
    let hasAmount = cards.contains { $0.range(of: #"^(?:已用(?:完)?|剩余)\s*[\d,]+"#, options: .regularExpression) != nil }
    guard hasAmount else { return [] }
    let plan = rows[..<start].first { $0.hasSuffix("套餐") && !$0.hasPrefix("升级") }
    return [plan].compactMap { $0 } + cards
}

func waitForDoubaoDetails(seconds: Double) -> [String] {
    let deadline = Date().addingTimeInterval(seconds)
    repeat {
        if let details = doubaoDetailLines(in: allElements()), !details.isEmpty { return details }
        Thread.sleep(forTimeInterval: 0.35)
    } while Date() < deadline
    return []
}

func readDoubaoQuota() -> [String] {
    var elements = allElements()
    if let opened = doubaoDetailLines(in: elements) {
        return opened.isEmpty ? waitForDoubaoDetails(seconds: 6) : opened
    }

    func waitForMenu(seconds: Double) {
        let deadline = Date().addingTimeInterval(seconds)
        repeat {
            elements = allElements()
            if doubaoUsageItem(in: elements) != nil { return }
            Thread.sleep(forTimeInterval: 0.35)
        } while Date() < deadline
    }
    if doubaoUsageItem(in: elements) == nil {
        openDoubaoAccountWithShortcut()
        waitForMenu(seconds: 5)
    }
    if doubaoUsageItem(in: elements) == nil,
       let account = elements.first(where: { role($0) == kAXPopUpButtonRole && elementText($0).hasSuffix("套餐") }) {
        press(account)
        waitForMenu(seconds: 2)
        if doubaoUsageItem(in: elements) == nil && targetApp.isActive {
            clickWithMouse(account)
            waitForMenu(seconds: 4)
        }
    }
    guard let item = doubaoUsageItem(in: elements) else { return [] }
    let plan = elements.first { role($0) == kAXStaticTextRole && elementText($0).hasSuffix("套餐") }
    let summary = [plan.map(elementText), elementText(item)].compactMap { $0 }
    press(item)
    var details = waitForDoubaoDetails(seconds: 2)
    if details.isEmpty, targetApp.isActive, let currentItem = doubaoUsageItem(in: allElements()) {
        // Some Electron builds acknowledge AXPress without opening the menu item.
        clickWithMouse(currentItem)
        details = waitForDoubaoDetails(seconds: 6)
    }
    return summary + details
}

func isRelevant(_ line: String) -> Bool {
    switch provider {
    case "codex":
        return line.contains("小时用量上限") || line.contains("每周限额") || line.contains("额度：") || line.contains("额度已用完") || line.contains("重置") || line.range(of: "^剩余\\s*[\\d.]+%$", options: .regularExpression) != nil
    default:
        return line.contains("充值余额") || line.contains("赠金余额") || line.contains("赠送余额") || line.range(of: "¥\\s*[\\d,.]+", options: .regularExpression) != nil
    }
}

func relevantLines() -> [String] {
    var seen = Set<String>()
    var lines: [String] = []
    for element in allElements() {
        let text = elementText(element)
        guard !text.isEmpty else { continue }
        for rawLine in text.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if isRelevant(line) && !seen.contains(line) {
                seen.insert(line)
                lines.append(line)
            }
        }
    }
    return lines
}

func hasData(_ lines: [String]) -> Bool {
    let text = lines.joined(separator: "\n")
    switch provider {
    case "codex": return text.contains("小时用量上限") && text.contains("每周限额")
    case "doubao": return !lines.isEmpty
    default: return text.contains("充值余额") && (text.contains("赠金余额") || text.contains("赠送余额"))
    }
}

func waitForData(seconds: Double) -> [String] {
    let deadline = Date().addingTimeInterval(seconds)
    var lines = relevantLines()
    while !hasData(lines) && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.8)
        lines = relevantLines()
    }
    return lines
}

var lines = provider == "doubao" ? readDoubaoQuota() : relevantLines()
if !hasData(lines) && provider == "codex" {
    if let usage = findControl({ _, text in text == "用量" || text.hasSuffix(" 用量") }) { press(usage) }
    lines = waitForData(seconds: 12)
} else if !hasData(lines) && provider == "deepseek" {
    if let settings = findControl({ _, text in text == "设置" }) {
        press(settings)
    } else if let account = findControl({ _, text in text.contains("账号菜单") }) {
        press(account)
        Thread.sleep(forTimeInterval: 0.8)
        if let settings = findControl({ _, text in text == "设置" }) { press(settings) }
    }
    lines = waitForData(seconds: 12)
}

guard hasData(lines) else {
    let hints = [
        "codex": "请在 ChatGPT App 中打开“用量”面板后重试。",
        "doubao": "请在豆包 App 中打开账户菜单，显示“可用额度”后重试。",
        "deepseek": "请在 DeepSeek Harness 中打开“设置 > 账号与余额”后重试。",
    ]
    FileHandle.standardError.write((hints[provider]! + "\n").data(using: .utf8)!)
    exit(5)
}

let output = try JSONSerialization.data(withJSONObject: ["provider": provider, "lines": lines], options: [])
FileHandle.standardOutput.write(output)
