import XCTest

// Plays the Sabeel Cafe game once in the app, as a player would: start, the lead form with consent,
// scratch (Reveal all), the prize. Needs the game link set on the brand's site.
// Run with a phone number that has not played yet:  PLAYER_PHONE=01099991773 (default)
final class PlayTests: XCTestCase {
    func testPlayTheGame() throws {
        let app = XCUIApplication()
        app.launch()
        let web = app.webViews.firstMatch
        let start = web.buttons["Scratch now"]
        XCTAssertTrue(start.waitForExistence(timeout: 90), "the game loads in the app")
        sleep(2)
        start.tap()

        let name = web.textFields.element(boundBy: 0)
        XCTAssertTrue(name.waitForExistence(timeout: 20))
        name.tap(); name.typeText("Sabeel iPhone")
        let phone = web.textFields.element(boundBy: 1)
        phone.tap(); phone.typeText(ProcessInfo.processInfo.environment["PLAYER_PHONE"] ?? "01099991773")
        app.toolbars.buttons["Done"].firstMatch.tapIfThere()
        // The terms box: the required consent (the offers box stays unticked).
        let terms = web.switches.element(boundBy: 0)
        if terms.exists { terms.tap() } else { web.checkBoxes.element(boundBy: 0).tap() }
        sleep(1)
        web.buttons.matching(NSPredicate(format: "label == 'Continue' OR label == 'متابعة'")).firstMatch.tap()

        let reveal = web.buttons["Reveal all"]
        XCTAssertTrue(reveal.waitForExistence(timeout: 30), "the scratch card shows")
        sleep(3)
        reveal.tap()
        let result = web.staticTexts.matching(NSPredicate(format: "label == 'You won!' OR label == 'Not this time'")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 30), "the result shows")
        sleep(5)
    }
}

private extension XCUIElement {
    func tapIfThere() { if waitForExistence(timeout: 1) { tap() } }
}
