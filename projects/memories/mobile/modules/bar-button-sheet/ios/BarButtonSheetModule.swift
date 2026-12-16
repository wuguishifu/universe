import ExpoModulesCore
import UIKit

struct SheetOptions: Record {
  @Field var from: String = ""
  @Field var title: String = ""
  @Field var message: String = ""
  @Field var action: String = ""
  @Field var destructive: Bool = false
}

/// Shows an action sheet out of a bar's button. The buttons are React Native Screens' and Expo
/// Router's, which don't hand them out, so it's found by its accessibility label.
public class BarButtonSheetModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BarButtonSheet")

    AsyncFunction("show") { (options: SheetOptions, promise: Promise) in
      guard let presenter = self.appContext?.utilities?.currentViewController(),
        let root = presenter.view.window?.rootViewController
      else {
        throw NothingToPresentFromException()
      }
      let sheet = UIAlertController(
        title: options.title, message: options.message, preferredStyle: .actionSheet)
      sheet.addAction(
        UIAlertAction(title: options.action, style: options.destructive ? .destructive : .default) { _ in
          promise.resolve(true)
        })
      // Out of a button there's no Cancel to see, but a tap outside the sheet runs this.
      sheet.addAction(
        UIAlertAction(title: "Cancel", style: .cancel) { _ in
          promise.resolve(false)
        })
      if let popover = sheet.popoverPresentationController {
        if let item = barButtonItem(labeled: options.from, in: root) {
          popover.sourceItem = item
        } else {
          // An iPad crashes without something to point at.
          popover.sourceView = presenter.view
          popover.sourceRect = CGRect(
            x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY, width: 0, height: 0)
        }
      }
      presenter.present(sheet, animated: true)
    }.runOnQueue(.main)
  }
}

/// The button, in the bars of whichever screens are up.
private func barButtonItem(labeled label: String, in controller: UIViewController) -> UIBarButtonItem? {
  if controller.viewIfLoaded?.window != nil {
    let items =
      (controller.toolbarItems ?? []) + (controller.navigationItem.rightBarButtonItems ?? [])
      + (controller.navigationItem.leftBarButtonItems ?? [])
    if let item = items.first(where: { isLabeled($0, label) }) {
      return item
    }
  }
  for child in controller.children {
    if let item = barButtonItem(labeled: label, in: child) {
      return item
    }
  }
  return nil
}

/// Expo Router's toolbar buttons don't get the label they're given: only the view behind each, which
/// is its target, has it.
private func isLabeled(_ item: UIBarButtonItem, _ label: String) -> Bool {
  item.accessibilityLabel == label || (item.target as? UIView)?.accessibilityLabel == label
}

private final class NothingToPresentFromException: Exception {
  override var reason: String {
    "There's no screen up to show the sheet on"
  }
}
