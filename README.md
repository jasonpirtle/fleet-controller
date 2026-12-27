# Fleet Controller

See a fleet team at work and control it. The map shows each agent's health and draws a line when a ticket or message moves between agents.

**Today:** the live map, health, "Needs you" list and hand-off log. The buttons ask, message, stop, start, clear, bench or swap the model of an agent, and start or unblock tickets. Pause, moving a running ticket and attaching a skill wait for new fleet-api routes.

## Run

Needs Node 22+ and a running fleet-api. There is nothing to install.

```
npm start            # http://127.0.0.1:8880   (/?sample shows made-up data)
npm test             # no fleet-api needed
npm run check:fleet  # read-only: the live fleet-api still matches what the page reads
```

| Setting | Default |
|---|---|
| `FLEET_CONTROLLER_PORT` | `8880` |
| `FLEET_API_URL` | `http://127.0.0.1:8860` (loopback only) |
