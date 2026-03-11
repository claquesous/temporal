# Temporal Clock

![Temporal Clock screenshot](screenshot.png)

A clock where **6:00 AM is always sunrise and 6:00 PM is always sunset**, regardless of season or latitude.

## Concept

Standard clocks divide the day into fixed 24-hour segments unrelated to the sun. Temporal time anchors the clock to four solar events:

| Temporal Time | Solar Event |
|---|---|
| 6:00 AM | Sunrise |
| 12:00 PM | Solar noon (sun directly overhead) |
| 6:00 PM | Sunset |
| 12:00 AM | Solar nadir (sun directly below) |

Each quarter of the day (midnight→sunrise, sunrise→noon, noon→sunset, sunset→midnight) spans exactly 6 temporal hours, regardless of how long that quarter takes in real time. In summer, daytime temporal hours are longer; in winter, shorter.

## Setup

```
npm install
npm start
```

Requires [Node.js](https://nodejs.org) and [Electron](https://electronjs.org) (installed via `npm install`).

## Location

The clock uses your coordinates to calculate local sunrise/sunset times via [suncalc](https://github.com/mourner/suncalc).

- **Detect** — looks up your approximate location from your IP address using [ip-api.com](http://ip-api.com) (city-level accuracy, no account needed)
- **Manual entry** — enter latitude/longitude directly and click Save

Coordinates are stored in `localStorage` and persist between sessions. Default location is New York City.
