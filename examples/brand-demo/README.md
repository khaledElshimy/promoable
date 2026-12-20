# Sabeel Cafe: a made-up brand for testing Promoable

Sabeel Cafe is **not a real business**. It exists so the whole Promoable journey can be tested and
recorded the way a real client would use it:

1. A marketer signs up on the Promoable website, builds a scratch-card campaign in Sabeel's look and launches it,
   then adds the other three games as their own campaigns.
2. Sabeel's own website has four game buttons. Each opens its game in a pop-up with Sabeel's game link for it
   (`…/play/embed/?client=<Sabeel's client id>&game=<game id>`),
   and the pop-up closes by itself when the game says the play is done.
3. Sabeel's Android and iPhone apps show the same page, so players can also play inside an app.
4. Every finished play is sent from Promoable's server to Sabeel's server (the signed postback), where it shows on a results page.

Everything here is test material. Player names are labelled as tests and use the test phone numbers
01099991770 and up.

## What's in this folder

| Folder | What it is |
| --- | --- |
| `brand/` | The brand: logo, background, scratch cover, scratch card background, card back, gift picture and one picture per prize (all drawn by `make-assets.py`), `campaign.json` with every setting the marketer enters (texts in English and Arabic, prizes with their pictures, chances, daily limits, dates, each game's button, intro and start text, and each game's own look under `looks`), and `games.json` with the four live game links. |
| `site/` | Sabeel's website and server (Node, no packages). English at `/`, Arabic at `/ar`, with a button per game and one pop-up; terms pages; and `POST /promoable/postback`, which checks the signature and keeps the plays in memory. `/results?key=…` lists them with phone numbers masked. |
| `android/` | An Android app (Java, one screen) that opens the site in a WebView. |
| `ios/` | An iPhone app (SwiftUI, one screen) that opens the site in a WKWebView, with a UI test that plays the game. |
| `run/add-games.js` | Copies the scratch-card campaign into a live campaign for each other game (same brand, images, prizes and postback address), gives every game its own look and pictures from `campaign.json` (run it again after changing them: looks apply to live games at once), and writes `brand/games.json`. |
| `run/record.js` | Drives and records the whole journey with Playwright: `client`, `test`, `web`, `android`, `results`. |

## The website and receiver

```sh
cd site
POSTBACK_SECRET='<secret of game 1>,<secret of game 2>,…' \
RESULTS_KEY='<any long password for /results>' \
node server.js            # http://localhost:3000
npm test                  # signature check, masking, pages
```

| Setting | What it does |
| --- | --- |
| `GAME_LINK` | Optional: one game link, used only when `brand/games.json` has no links. |
| `POSTBACK_SECRET` | The campaigns' signing secrets, separated by commas (each campaign has its own). With them, postbacks with a wrong or old signature get 401. Without them, plays are kept but marked "not checked". |
| `RESULTS_KEY` | Password for `/results`. Without it the results page is closed. |

On staging it runs as the free Render web service `sabeel-cafe-test` (root directory
`examples/brand-demo/`, start command `node site/server.js`). Plays are kept in memory only, so a restart
clears them. That's fine for a test receiver; a real client keeps them in their own database.

### When the pop-up closes

Each game tells the page around it which step the player is on, with a `promoable:step` message
(`intro`, `lead`, `play`, `reveal`, `thanks`, or `played` for someone who already played). `done` is true on
`thanks` and `played`. The site closes the pop-up 3.5 seconds after `thanks`, marks the button "Played", and
unloads the game, so the next button starts clean. For `played` it stays open, so a returning player can
tap "Show my prize". The ✕ button, Esc and a tap outside close it at any time; that loses nothing, because a
drawn prize is kept on the phone and shown again next time. The messages carry no name, phone or code.

How a client checks a postback (as `site/server.js` does): the `Promoable-Signature` header is
`t=<unix time>,v1=<hex>`, where `v1` is HMAC-SHA256 of `"<t>.<raw body>"` with the signing secret.
Reject if it doesn't match or `t` is more than 5 minutes old. Use the `Promoable-Delivery` id to ignore
a retry you already handled.

## The apps

Both apps load `https://sabeel-cafe-test.onrender.com` (Arabic at `/ar` when the phone is in Arabic),
add `?app=android` or `?app=ios`, keep the game and Sabeel's pages inside the app, and open other links in
the browser. Debug builds can be inspected from the computer, which is how the recording drives them.

Android (needs Android Studio's SDK and JDK 17+):

```sh
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

iPhone (needs Xcode and [XcodeGen](https://github.com/yonaskolb/XcodeGen)):

```sh
cd ios
xcodegen                   # makes SabeelCafe.xcodeproj (not committed)
xcodebuild test -scheme SabeelCafe -destination 'platform=iOS Simulator,name=iPhone 16e'
```

The UI test taps "Scratch now", fills the form (phone from `PLAYER_PHONE`, default 01099991773), accepts
the terms, reveals the card and waits for the result.

## Recording the journey

```sh
cd run
OUT=~/Desktop/Promoable/recordings NODE_PATH=<repo>/node_modules node record.js client
```

Run the parts in order: `client` (sign-up, six setup steps with the scratch card's look and prize pictures,
launch, postback address), `looks` (the other three games' Game steps, each in its own look), `tour`, `test` (a test
postback), `web` (English and Arabic players on the site, then "already played"), `android` (needs a running
emulator with the app installed), then `results` (the site's results, CSV download, a live text change, a
prize change waiting for review and withdrawn, pause and restart). The iPhone part is the UI test above,
recorded with `xcrun simctl io <simulator> recordVideo`.

`client` keeps the test account, campaign id, signing secret and results key in `$OUT/.state.json`
(readable only by you). Don't commit that file. Set `PHONE_OVERRIDE` to play a rehearsal with a spare test number.
Each test phone can play each game once: give `testPlayers` new numbers before recording the plays again.
To record the setup with a throwaway account and keep the account Sabeel's site is wired to, run `client`
with `STATE` set to another file, and the other parts with the usual one.

Not covered by the recording: the Promoable team's admin approval and pause, which need the admin token.
