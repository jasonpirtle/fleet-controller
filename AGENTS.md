# Fleet Controller

Web page for watching and controlling a fleet team. Node 22+, no npm dependencies, no build step.

- Run: `npm start` (:8880). Test: `npm test`. Live contract, read-only: `npm run check:fleet`.

## Rules

1. fleet-api over HTTP is the only dependency. If data is missing, add a fleet-api route first. One local exception: on Windows, the server sends desktop toast notifications via built-in PowerShell (passing text only through environment variables) and saves seen item IDs in a local state file; set `FLEET_CONTROLLER_NOTIFY=off` to disable it.
2. A new proxied read goes in `ROUTES` (`server.mjs`) and `CONTRACT` (`scripts/check-fleet.mjs`). A new write goes in `WRITES` with only the fields it needs, and its request in `public/controller-actions.js`.
3. Escape everything that came from an agent before it reaches HTML.
4. Never test by messaging, stopping or clearing live agents. Use `/?sample` or a fake fleet-api.
5. Red and amber mean trouble (or Stop). The page policy blocks `style` attributes: use a class, or `data-width` / `data-color` / `data-picture` through `put()`.

`public/controller-map.js` turns fleet data into the map (pure functions); `public/controller.js` draws it.
