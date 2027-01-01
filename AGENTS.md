# Fleet Controller

Web page for watching and controlling a fleet team. Node 22+, no npm dependencies, no build step.

- Run: `npm start` (:8880). Test: `npm test`. Live contract, read-only: `npm run check:fleet`.

## Start here

**What it does:** the page shows who is working, blocked or idle, follows each ticket, and lets Jay message, start and stop agents. All data comes from fleet-api (:8860).

**How work moves:** ticket → `pm` routes → `be` or `fe` builds → `pt` tests → `po` accepts and merges.

**Sending work**
- Open a ticket: `POST http://127.0.0.1:8860/tickets {request, workspace: "fleet-controller", from}`. Put the "Done when" list in the text: `pm` cannot read GitHub.
- A plain message is for questions. `pt` cannot run tests from one.
- Sign with your own agent name. Replies go to that name and start that agent.
- Blocked ticket: fix the cause, then `POST /tickets/:id/continue {stage, note}`. The note reaches only the next agent.

**Testing**
- Run `npm test`, and `npm run check:page` for screen changes. Jay's screen is 1280 x 680.
- Real run: a spare `FLEET_CONTROLLER_PORT`, with `FLEET_CONTROLLER_READONLY=1` and `FLEET_CONTROLLER_NOTIFY=off`. Stop only the copy you started.
- A test fails? Run it on plain `master` too, and say which failures are old.

**Going live**
- :8880 runs from the main folder, `C:\claude\fleet-controller`. Updating that folder changes the live page, so never build there.
- A change to `server.mjs` or a new page file also needs a restart. Ask Jay first.
- Start: `start-fleet-controller.cmd`. Restart: `C:\claude\aIOS\startup\restart-fleet-controller.cmd`.

**Known problems:** `gh issue list`. Check it before you file or build.

## Rules

1. fleet-api over HTTP is the only dependency. If data is missing, add a fleet-api route first. One local exception: on Windows, the server sends desktop toast notifications via built-in PowerShell (passing text only through environment variables) and saves seen item IDs in a local state file; set `FLEET_CONTROLLER_NOTIFY=off` to disable it.
2. A new proxied read goes in `ROUTES` (`server.mjs`) and `CONTRACT` (`scripts/check-fleet.mjs`). A new write goes in `WRITES` with only the fields it needs, and its request in `public/controller-actions.js`.
3. Escape everything that came from an agent before it reaches HTML.
4. Never test by messaging, stopping or clearing live agents. Use `/?sample` or a fake fleet-api.
5. Red and amber mean trouble (or Stop). The page policy blocks `style` attributes: use a class, or `data-width` / `data-color` / `data-picture` through `put()`.

`public/controller-map.js` turns fleet data into the map (pure functions); `public/controller.js` draws it.
