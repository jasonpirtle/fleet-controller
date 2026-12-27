# Fleet Controller

Web page for watching and controlling a fleet team. Node 22+, no npm dependencies, no build step.

- Run: `npm start` (:8880). Test: `npm test`. Live contract, read-only: `npm run check:fleet`.

## Rules

1. fleet-api over HTTP is the only dependency. If data is missing, add a fleet-api route first.
2. A new proxied route goes in `ROUTES` (`server.mjs`) and `CONTRACT` (`scripts/check-fleet.mjs`).
3. Escape everything that came from an agent before it reaches HTML.
4. Never test by messaging, stopping or clearing live agents. Use `/?sample` or a fake fleet-api.
5. Red and amber mean trouble (or Stop). Things move only when something really happened.

`public/controller-map.js` turns fleet data into the map (pure functions); `public/controller.js` draws it.
