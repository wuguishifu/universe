import ExpoModulesCore
import UIKit

/// How long the bar takes to fade in or out.
private let fadeDuration: TimeInterval = 0.25

public class NavigationBarFadeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NavigationBarFade")

    View(NavigationBarFadeView.self) {
      Prop("visible") { (view, visible: Bool?) in
        view.visible = visible ?? true
      }
    }
  }
}

/// Fades the navigation bar of the screen it's rendered in. The bar stays shown as far as the
/// navigation controller knows, only transparent: a bar that's hidden has to come back while the
/// screen closes, and the screen below can't be used until it has. Transparent, it also lets taps
/// through to what's under it.
class NavigationBarFadeView: ExpoView {
  var visible = true {
    didSet {
      if visible != oldValue { apply(animated: true) }
    }
  }

  private weak var navigationBar: UINavigationBar?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      navigationBar = findViewController()?.navigationController?.navigationBar
      apply(animated: false)
    } else if let navigationBar {
      // The screens below share the bar, so it can't stay faded out once this one is gone.
      UIView.performWithoutAnimation { navigationBar.alpha = 1 }
    }
  }

  private func apply(animated: Bool) {
    guard let navigationBar else { return }
    let alpha: CGFloat = visible ? 1 : 0
    guard animated else {
      UIView.performWithoutAnimation { navigationBar.alpha = alpha }
      return
    }
    UIView.animate(
      withDuration: fadeDuration,
      delay: 0,
      options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseInOut]
    ) {
      navigationBar.alpha = alpha
    }
  }

  private func findViewController() -> UIViewController? {
    var responder: UIResponder? = self
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }
}
