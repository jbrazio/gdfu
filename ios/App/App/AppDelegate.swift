import UIKit
import Capacitor
import CoreSpotlight
import UniformTypeIdentifiers

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        indexForSpotlight()
        return true
    }

    // Spotlight only matches the display name ("GFSK DFU"); this item adds search terms.
    // Re-indexed on every launch (same identifier, so it replaces itself) to follow language changes.
    private func indexForSpotlight() {
        let terms: [String: (String, String)] = [ // lproj: (subtitle, localised keywords)
            "en-GB": ("Updates over long distances", "firmware,update,radio"),
            "pt-PT": ("Actualize a longa distância", "firmware,actualização,rádio"),
            "pt-BR": ("Atualize longa distância", "firmware,atualização,rádio"),
            "zh-Hans": ("远距离固件更新", "固件,更新,无线电,蓝牙"),
            "fr": ("Mises à jour longue distance", "firmware,mise à jour,radio"),
            "de": ("Updates über große Distanzen", "Firmware,Update,Funk"),
            "ko": ("원거리 펌웨어 업데이트", "펌웨어,업데이트,무선"),
            "es": ("Actualice larga distancia", "firmware,actualización,radio"),
        ]
        let (subtitle, local) = terms[Bundle.main.preferredLocalizations.first ?? ""] ?? terms["en-GB"]!
        let attributes = CSSearchableItemAttributeSet(contentType: .content)
        attributes.title = "GFSK DFU"
        attributes.contentDescription = subtitle
        attributes.keywords = (local + ",GFSK,FSK,DFU,OTA,meshcore,nRF52,bootloader,BLE,LoRa,T114,RAK,Heltec")
            .components(separatedBy: ",")
        let item = CSSearchableItem(uniqueIdentifier: "app", domainIdentifier: nil, attributeSet: attributes)
        CSSearchableIndex.default().indexSearchableItems([item]) { error in
            if let error { print("Spotlight indexing failed: \(error)") }
        }
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
