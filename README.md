# Fleet Controller

See a fleet team at work and control it. The map shows each agent's health and draws a line when a ticket or message moves between agents.

**Today:** the live map, health, "Needs Jay" list and hand-off log. The buttons ask, message, stop, start, clear, bench or swap the model of an agent, and start or unblock tickets. Pause, moving a running ticket and attaching a skill wait for new fleet-api routes.

## Run

Needs Node 22+ and a running fleet-api. There is nothing to install.

```
npm start            # http://127.0.0.1:8880   (/?sample shows made-up data)
start-fleet-controller.cmd   # Windows: the same, in the background
npm test             # no fleet-api needed
npm run check:fleet  # read-only: the live fleet-api still matches what the page reads
```

| Setting | Default |
|---|---|
| `FLEET_CONTROLLER_PORT` | `8880` |
| `FLEET_API_URL` | `http://127.0.0.1:8860` (loopback only) |
| `FLEET_CONTROLLER_NOTIFY` | `on` (Windows toast notifications via built-in PowerShell; set `off` to disable; no-op outside Windows) |
| `FLEET_CONTROLLER_NOTIFY_STATE` | `%LOCALAPPDATA%\fleet-controller\notify-state.json` (seen notification IDs across restarts) |

**Local exception:** the only local side effect outside `fleet-api` over HTTP is the Windows desktop notification sent by the server when new items need Jay (using built-in PowerShell with text passed strictly via environment variables, and persisting seen item IDs locally). Set `FLEET_CONTROLLER_NOTIFY=off` to turn it off.
