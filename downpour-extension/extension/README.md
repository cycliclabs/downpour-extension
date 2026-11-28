# Downpour Screen Time (Chrome / Edge / Brave)

Install / update
1. Open chrome://extensions and turn on "Developer mode".
2. "Load unpacked" and pick this folder (when updating: replace the files, then press the reload icon on the extension).
   Keep the four PNGs inside the `icons/` folder next to manifest.json.
3. Open your Downpour page, click the extension icon, press "Connect this page as Downpour" (only needed once).
4. Reload tabs that were already open so the extension can see them.
   Data recorded by older versions is moved into the new format automatically.

What counts as time on a site
- The tab is visible (not a background tab, not a minimised or covered window), AND
- a video you can see is playing (or audio is audible), OR you are in the window and
  moved the mouse, scrolled, typed or touched it within the last 30 seconds.
- Embedded players (an iframe) count while their video plays and are credited to the player's site.
- A moment is never counted twice: if two tabs are active at once, that time is credited once.
- Nothing counts while the screen is locked, or while tracking is paused (popup switch).
- The Downpour page itself is not counted.

Privacy
Only hostnames and durations are stored (in hourly buckets, one storage key per day), in this browser. Data is sent only to the
origins you connect from the popup, and only to that page via postMessage. Nothing leaves your device.
