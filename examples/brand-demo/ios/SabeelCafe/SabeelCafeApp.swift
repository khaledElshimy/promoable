import SwiftUI
import WebKit

// Sabeel Cafe (a made-up test brand): one screen with the brand's page and its Promoable game inside.
// The game runs in an iframe from Promoable's site; links to other sites open in Safari.
@main
struct SabeelCafeApp: App {
    var body: some Scene {
        WindowGroup { BrandPage().ignoresSafeArea(edges: .bottom) }
    }
}

struct BrandPage: UIViewRepresentable {
    static var siteURL: URL {
        let base = (Bundle.main.object(forInfoDictionaryKey: "SiteURL") as? String) ?? "https://sabeel-cafe-test.onrender.com"
        let arabic = (Locale.preferredLanguages.first ?? "en").hasPrefix("ar")
        return URL(string: base + (arabic ? "/ar" : "/") + "?app=ios")!
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default() // the game remembers a finished play
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.customUserAgent = nil
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true } // Safari can inspect debug builds
        #endif
        web.load(URLRequest(url: Self.siteURL))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let url = action.request.url
            let main = action.targetFrame?.isMainFrame ?? true
            // The game's iframe and the brand's own pages stay in the app; other sites open in Safari.
            if main, let url, let host = url.host, host != BrandPage.siteURL.host, action.navigationType == .linkActivated {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }
    }
}
