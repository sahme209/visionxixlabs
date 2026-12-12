# Switchboard: where your tools plug in

Owner request, 5 December 2026: after the pipeline Flight path, show V19's other core ideas in a new
way instead of lists. This is the fifth: integrations.

## What it shows

The cockpit Integrations page opens with one picture built from the connection rows the page already
reads (GitHub, V19 Code, Slack, Teams, Linear, Airflow, the three clouds and the read-only signal
providers). Nothing new is fetched.

| Part | Meaning |
|---|---|
| Line through the middle | The path every change takes: Source, Build and test, Approve, Deploy, Watch |
| Plug above the line, dotted lead | The tool tells V19 things (read-only signals) |
| Plug below the line, solid lead with a tick | V19 does things in the tool, under the workspace's approval rules |
| A tool on both sides | It does both (GitHub, V19 Code, Linear, Airflow) |
| Dot on the plug | Green connected, amber needs a check, red revoked or failed, with the state in words underneath |
| "3 more can plug in here" | Tools this page can connect at that step that are not connected. They are counted, never drawn, so the picture is not a wall of logos |

Trouble sorts first at each step and is repeated in words under the picture. At most six plugs are
drawn per side of a step; the rest are counted ("2 more plugged in").

What leads into it: the summary counts above say how many connections are healthy; the Switchboard says
where each one sits in a release and which direction it works in. The lists below still do the
connecting.

## Close-up

Click a tool and the picture opens that connection ([close-up](close-up.md)): when it was connected,
when V19 last checked or read it, and when it was suspended or revoked, each to the second and only
when that time is stored. Beside the steps: the step of the path it works at, whether it tells V19
things or V19 acts in it, and its state now. A connection with no stored times says so.
The close-up's button takes the viewer to that tool's own row further down the page, opening its group
first: "Reconnect it" for a revoked or failed connection, "Check this connection" for one that needs a
look, otherwise "Go to its settings" (`sbGoToLabel`). Release-signal tools go to the Release signals
group. The picture changes nothing itself; connecting and reconnecting stay with the row's own button.
`components/cockpit/Switchboard.tsx` holds which plug is open.

## Code

- `lib/integrations/switchboard.ts`: pure layout and the provider table (`SB_PROVIDERS`: step and
  direction of every tool the page can connect). Add a row there when the page gains a provider; a test
  fails if a signal provider is missing.
- `lib/integrations/switchboardRender.ts`: drawing; takes `createElement`, no hooks or handlers, so
  the page draws it on the server.
- `lib/integrations/switchboard.css`: own stylesheet (`.sb-*`), light theme and reduced motion included.
- Mounted in `app/control/integrations/page.tsx`. Tests: `lib/integrations/__tests__/switchboard.test.ts`.
