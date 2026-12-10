# ESP Web Tools (vendored)

[ESP Web Tools](https://github.com/esphome/esp-web-tools) flashes ESP32 boards from the browser
(Web Serial) and sets up their Wi-Fi with Improv Serial. The MyAstroDisplay installer page
(`/myastrodisplay/`) uses it.

- Version: 10.5.2, from the npm package `esp-web-tools@10.5.2` (`dist/web/`, unchanged).
- License: Apache-2.0 (`10.5.2/LICENSE`), compatible with this site's AGPL-3.0.
- Vendored, not loaded from a CDN (organization standards, section 5). It contacts nothing by
  itself: it fetches only the manifest and image the page gives it.

To update: `npm pack esp-web-tools@<version>`, copy `package/dist/web/*.js` and `package/LICENSE`
into a new `<version>/` folder, point the page's `<script>` at it, and delete the old folder.
