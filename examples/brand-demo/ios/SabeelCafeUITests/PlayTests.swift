import XCTest

// Plays the Sabeel Cafe scratch card once in the app, as a player would: the game's button on Sabeel's
// page, start, the lead form with consent, scratch (Reveal all), the prize, then the thank-you screen,
// after which the pop-up closes by itself. Needs the game links on the brand's site.
// Run with a phone number that has not played yet:  PLAYER_PHONE=01099991773 (default)
final class PlayTests: XCTestCase {
    func testPlayTheGame() throws {
        let app = XCUIApplication()
        app.launch()
        let web = app.webViews.firstMatch
        let pick = web.buttons.matching(NSPredicate(format: "label CONTAINS 'Scratch card'")).firstMatch
        XCTAssertTrue(pick.waitForExistence(timeout: 90), "Sabeel's page shows the game buttons")
        sleep(2)
        pick.tap()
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
        web.buttons["Continue"].tap()
        // Thank you; the game tells the page it is done and the pop-up closes.
        XCTAssertTrue(web.buttons["✕ Close"].waitForNonExistence(timeout: 15), "the pop-up closes after the thank-you screen")
        sleep(3)
    }
}

private extension XCUIElement {
    func tapIfThere() { if waitForExistence(timeout: 1) { tap() } }
}
