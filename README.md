# Greenhouse Connect — interactive product demo

A self-contained static website that lets commercial growers try the Greenhouse Connect
remote monitoring and automation dashboard before the hardware ships. All readings,
equipment states and alerts are **simulated in the browser**. No equipment is connected.

## Deploy

1. Copy the whole `greenhouse-connect` folder (or the contents of the ZIP) into a
   subdirectory on your web server, for example `/var/www/html/greenhouse-connect/`.
2. Open `https://your-server/greenhouse-connect/` in a browser.

That's it. There is no build step, backend, database, API key, CDN or install. All paths
are relative, so the folder works under any subdirectory name. Any static web server works
(Apache, nginx, IIS, S3/CloudFront and so on); the standard MIME types for `.html`, `.css`,
`.js`, `.svg` and `.woff2` are all it needs.

```
greenhouse-connect/
├── index.html
├── README.md
├── THIRD-PARTY-NOTICES.txt
└── assets/
    ├── css/app.css
    ├── js/icons.js     (Lucide SVG icon sprite)
    ├── js/engine.js    (simulation, automation engine, alerts, history, storage)
    ├── js/chart.js     (responsive SVG line chart)
    ├── js/app.js       (dashboard UI)
    ├── fonts/          (DM Sans, self-hosted)
    └── favicon.svg
```

## Using the demo

- **Greenhouses:** switch between three greenhouses in the top bar. Each has its own
  readings, equipment, rules, schedules and scenarios.
- **History:** click the Temperature, Humidity or Light widget (or its "View history"
  link) to expand a chart. Choose 24 hours, 7 days or 30 days, hover or drag for exact
  values, click the legend to hide or show a sensor, and press Close (or Esc) to collapse it.
- **Simulation console:** the "Simulate" button opens a small panel where you can trigger
  overheating, excessive humidity, low light, a cold snap, a low battery, a sensor
  disconnection or a gateway outage, then watch the alerts and equipment respond.
  Reports arrive every 10 s in accelerated mode, or every 2 min (like the hardware) in
  real-time mode.
- **Starting scenario:** Greenhouse 1 reads 76.2°F / 82.4°F / 88.1°F (intake / center /
  exhaust). The 82.2°F average looks fine, but the exhaust end is overheating. The
  ventilation rule watches the *maximum* reading, so the fans run. To see hysteresis,
  trigger Overheating in Greenhouse 2: the fans turn on above 85°F and stay on until the
  maximum falls below 82°F.
- **Saving and reset:** changes are saved in the browser's localStorage on that device.
  "Reset demo" (sidebar or footer) restores the starting scenario.

## Notes

- Light readings follow the viewer's local clock (daylight from 6 AM to 8 PM), so at night
  natural light reads near 0 lx and the lighting rule stays off outside its active hours.
- The demo also opens directly from disk (`file://`). Serving it from a web server is
  recommended; some browsers block the font preload hint on `file://`, but the page still
  works.
- Supported browsers: current Chrome, Edge, Safari (iOS 15.4+) and Firefox.
