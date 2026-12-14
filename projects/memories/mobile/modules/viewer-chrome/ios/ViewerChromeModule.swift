import ExpoModulesCore
import UIKit

/// How long the bar and the backdrop take to fade in or out.
private let fadeDuration: TimeInterval = 0.25
/// Closed any way but a drag (the back button), the screen zooms away faster than `fadeDuration`,
/// and JS only hears of it once it's started.
private let closingFadeDuration: TimeInterval = 0.12
private let backdropColor = UIColor.black

/// Posted by expo-router's zoom transition (patched, see patches/) when a drag to dismiss the
/// zoomed screen begins, with that screen's view controller as the object.
private let zoomDismissalWillBegin = Notification.Name("ExpoRouterZoomInteractiveDismissWillBegin")

public class ViewerChromeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ViewerChrome")

    View(ViewerChromeView.self) {
      Prop("barVisible") { (view, visible: Bool?) in
        view.barVisible = visible ?? true
      }
      Prop("backdropVisible") { (view, visible: Bool?) in
        view.backdropVisible = visible ?? true
      }
    }
  }
}

/// The chrome of the screen it's rendered in, done natively:
///
/// - Its navigation bar fades instead of hiding. Shown as far as the navigation controller knows,
///   the bar doesn't have to come back while the screen closes (holding up the screen below), and
///   faded out it lets taps through to what's under it.
/// - Its black backdrop is a view of this one's own, behind the screen's content, rather than a
///   React Native style (React Native re-applies its styles' backgrounds over anything set
///   natively), so a zoom transition can fade it while only the item moves: in as the screen opens,
///   out the moment a drag to dismiss begins (before JS could hear of it), and back if the drag is
///   let go short. The screen's own view is made clear: left without a background, UIKit fills a
///   zoomed screen with the system's.
class ViewerChromeView: ExpoView {
  var barVisible = true {
    didSet {
      if barVisible != oldValue { fadeBar(animated: true) }
    }
  }
  var backdropVisible = true {
    didSet {
      if backdropVisible != oldValue {
        fadeBackdrop(to: backdropVisible, duration: backdropVisible ? fadeDuration : closingFadeDuration)
      }
    }
  }

  private let backdrop = UIView()
  private weak var controller: UIViewController?
  private weak var navigationBar: UINavigationBar?
  private var dismissalObserver: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    backdrop.backgroundColor = backdropColor
    backdrop.isUserInteractionEnabled = false
    addSubview(backdrop)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    backdrop.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      controller = findViewController()
      navigationBar = controller?.navigationController?.navigationBar
      controller?.view.backgroundColor = .clear
      fadeBar(animated: false)
      showBackdropWithTransition()
      observeDismissal()
    } else {
      // The screens below share the bar, so it can't stay faded out once this one is gone.
      if let navigationBar {
        UIView.performWithoutAnimation { navigationBar.alpha = 1 }
      }
      if let dismissalObserver { NotificationCenter.default.removeObserver(dismissalObserver) }
      dismissalObserver = nil
    }
  }

  private func fadeBar(animated: Bool) {
    guard let navigationBar else { return }
    let alpha: CGFloat = barVisible ? 1 : 0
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

  /// Opening, the backdrop fades in with the transition, the screen below showing around the item
  /// as it zooms. Otherwise it's simply there.
  private func showBackdropWithTransition() {
    let backdrop = self.backdrop
    guard backdropVisible, let coordinator = controller?.transitionCoordinator else {
      backdrop.alpha = backdropVisible ? 1 : 0
      return
    }
    backdrop.alpha = 0
    coordinator.animate(alongsideTransition: { _ in
      backdrop.alpha = 1
    }, completion: { [weak self] context in
      guard let self else { return }
      backdrop.alpha = !context.isCancelled && self.backdropVisible ? 1 : 0
    })
  }

  private func fadeBackdrop(to visible: Bool, duration: TimeInterval) {
    let backdrop = self.backdrop
    UIView.animate(
      withDuration: duration,
      delay: 0,
      options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]
    ) {
      backdrop.alpha = visible ? 1 : 0
    }
  }

  private func observeDismissal() {
    guard dismissalObserver == nil else { return }
    dismissalObserver = NotificationCenter.default.addObserver(
      forName: zoomDismissalWillBegin, object: nil, queue: .main
    ) { [weak self] notification in
      guard let self, let controller = self.controller,
        (notification.object as AnyObject?) === controller
      else { return }
      self.fadeBackdrop(to: false, duration: fadeDuration)
      self.restoreBackdropIfCancelled(attempts: 5)
    }
  }

  /// The transition starts just after the drag does: once it has, a drag let go short brings the
  /// backdrop back as the item returns.
  private func restoreBackdropIfCancelled(attempts: Int) {
    DispatchQueue.main.async { [weak self] in
      guard let self, let controller = self.controller else { return }
      guard let coordinator = controller.transitionCoordinator else {
        if attempts > 0 { self.restoreBackdropIfCancelled(attempts: attempts - 1) }
        return
      }
      coordinator.notifyWhenInteractionChanges { [weak self] context in
        guard let self, context.isCancelled else { return }
        self.fadeBackdrop(
          to: true, duration: max(0.15, context.transitionDuration * context.percentComplete))
      }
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
