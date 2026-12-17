# Chess

## Play online

[Deploy to Render Free](https://render.com/deploy?repo=https://github.com/dxpressedskittle/Chess-server)

1. Sign in to Render, connect this repo if asked and check that the web service says **Free**.
2. Apply the blueprint. Once the service is live, open its `.onrender.com` address.
3. Click **Host tournament** and share the six-character code, invite link or QR code. Everyone plays in a browser.

The free server can take a minute to wake up. Open it before everyone joins. Games live in memory, so a restart or redeploy clears them. Automatic deploys are off.

Drag a piece or tap two squares. On your opponent’s turn, that queues one premove. Right-click the board, press Esc or tap **Cancel premove** to clear it.

Right-drag to draw an arrow. On a phone, tap **Draw arrows**, then drag or tap two squares. Draw the same arrow again to remove it. Only you can see your arrows.

## Run it yourself

Only the host needs [Git](https://git-scm.com/downloads) and [Bun](https://bun.sh/docs/installation). Everyone else just needs a browser.

### First run

Open PowerShell in the folder where you keep your projects. Skip either clone if you already have that repo. Keep the two folders side by side.

```powershell
git clone https://github.com/dxpressedskittle/projects.git
git clone https://github.com/dxpressedskittle/Chess-server.git
cd Chess-server
bun install --frozen-lockfile
bun run src/index.ts
```

Open the printed link in two tabs. Click **Start match** in one and join with the room code in the other. Press **Ctrl+C** to stop the server.

Next time, just run `bun run src/index.ts` from `Chess-server`. If you use Python, `python dev.py chess` from `projects` also installs the dependencies for you.

## LAN

`127.0.0.1` only works on your own computer. To play across devices, stop the local server and run `ipconfig`. Find the IPv4 address under your connected Ethernet or Wi-Fi adapter.

From `Chess-server`, replace the example IP with yours and run both lines in PowerShell.

```powershell
$env:CHESS_HOST = "192.168.1.42"
bun run src/index.ts
```

Open the printed address on a second device before starting a tournament. If it only works on the host, check that the IP is correct and ask school IT if devices can reach each other on TCP port 3100.

HTTP is unencrypted. On a shared network, use a school-approved certificate for the host IP. Set `$env:CHESS_CERT` and `$env:CHESS_KEY` to the certificate and key file paths before starting Bun. Keep the key outside both repos.

## School tournament

1. Click **Host tournament**, enter your name and pick the time and rounds. The defaults are 32 seats including you and up to 5 rounds.
2. Share the invite link or QR code. Players enter a nickname and click **Join**.
3. Check the player list, then click **Start tournament**. Keep the terminal open and save the scores before you stop the server.

After your game or during a bye, use **View board** to watch another game. The next round starts 10 seconds after the last game ends.

<details>
<summary>Pairings, scoring and reconnecting</summary>

With two players, the first win ends the tournament. Draws get a rematch with colors swapped until the round limit.

If there are enough rounds, everyone plays each other once. Otherwise the first round is random, then players with similar scores get paired. Byes rotate.

A win or bye earns 1 point. A draw earns ½. Ties go to more wins, then the total points of opponents played. Exact ties share a place.

**Resign** ends your game. **Withdraw** takes you out of future rounds too. Refresh the same tab to reconnect. Clocks keep running while you're away.

</details>

Run `bun test` in `Chess-server` to check the game rules and tournament logic.

## Updating the hosted board

The Render build fetches the chess files from a pinned commit of [projects](https://github.com/dxpressedskittle/projects). To update the board, change `version` in `scripts/build-client.ts`, push and deploy the latest commit in Render between games.
