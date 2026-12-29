# tvSpritz

Spritz-style (RSVP) ebook reader for an Android TV stick (Android 9 / API 28), controlled from a
browser on the same Wi-Fi (e.g. Chrome on iPad).

- **TV app**: full-screen display, one flash at a time, pivot letter highlighted. It runs a web server on port 8080,
  or another port if something else on the stick (such as VLC) has taken it.
- **Controller**: open the address shown on the TV, usually `http://<tv-ip>:8080` (there's a QR code too). Load EPUB/PDF/TXT,
  see the page with the cursor, tap any word to jump there, play/pause, skip by sentence/paragraph/chapter,
  and change speed, words-per-flash, max characters, pauses, size, font, colors and layout live.
- Books are parsed in the browser and stored on the TV, along with your position in each book and your settings.

## Reading on the tablet
**With the stick on:** use *Read on* at the top of the controller page.
- *TV*: the TV shows the words. *Tablet*: the tablet does, and the TV stays paused. *Both*: the TV sets the pace.
- Your place is saved on the stick, so you can move between them. If the Wi-Fi drops while you read on the
  tablet, keep going; the place is sent when it reconnects (as long as the page stays open).
- That page isn't secure (plain http), so browsers won't let it keep the screen awake. If the iPad dims while
  you read, raise *Settings > Display & Brightness > Auto-Lock*.

**With the stick off, or away from home:** a separate copy lives on the iPad's home screen and works offline.
It has its own books, place and settings.
```powershell
node tools\build-tablet.js       # writes dist\tablet, a static site; host it on any https address
```
`.github/workflows/tablet.yml` publishes it to GitHub Pages when you run it by hand from the Actions tab.
On the iPad: open the address in Safari, Share > Add to Home Screen, open it from the icon once while online and
wait for the green dot, then add books. Deleting the icon can delete its books, so keep the original files.

## Build & install
```powershell
.\deploy.ps1 -Ip <tv-ip>        # build + adb connect + install + launch
.\gradlew test                  # unit tests
node tools\parity.js            # regenerate JS/Kotlin parity fixture (tokens, flashes, timing)
node --test tools\engine.test.js # tablet engine tests
node tools\browser-test.js      # both pages in headless Chrome, with the server stopped too
```
Enable *Developer options → USB/Network debugging* on the stick first; the first `adb connect` shows an
authorization prompt on the TV.
