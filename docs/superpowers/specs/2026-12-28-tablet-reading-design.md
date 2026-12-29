# Reading on the tablet, with or without the TV

Status: approved in conversation, 2026-12-28.

**Why:** keep reading on the iPad when the TV is busy, the stick is off, or away from home.

## What gets built
1. **Page served by the stick:** a "Read on" switch: TV / Tablet / Both.
   - TV: as today.
   - Tablet: pauses the TV; the tablet does its own timing and shows words large. Place is saved to the stick, so TV picks up there.
   - Both: same words on both; the TV sets the pace.
2. **Reading view:** fills the screen. Tap pauses; closing returns to the book page. Same speed, pauses, colors, focus letter as the TV; its own text size.
3. **Home-screen copy:** same reader, no switch, works offline. Books, place and settings stay on the tablet. Set up for GitHub Pages.

## Constraints
- Offline saving needs https; an https page cannot talk to the stick's plain ws://. Hence two copies.
- Timing and chunking must match the Kotlin engine; checked by shared fixtures.
- Nothing goes online without asking first. Books are never uploaded to the web address.

## Non-goals
Syncing books or place between the two copies; an iOS app; changing TV behaviour.

## Approaches
- **Home-screen web app (picked):** reuses the controller; free; no Mac. Safari storage is less sturdy.
- Native iOS app: could do everything in one app, but needs a Mac and $99/yr or weekly reinstalls.
- Leave the tab open: no hosting, but lost on any reload.
