# Chess server

Keep [projects](https://github.com/dxpressedskittle/projects) and Chess-server next to each other. Install Python 3.12 and Bun on the host. From `projects`, run `python dev.py chess` and open the printed address in two tabs to test it.

## LAN

1. On the host, run `ipconfig` and find the IPv4 address under the connected Ethernet or Wi-Fi adapter.
2. From `projects`, run `python dev.py chess --host 192.168.1.42` with your own address.
3. Open the printed address on both computers. Click Start match on one and enter the code on the other. Only share it with your opponent. The first person to join gets Black.

Use an approved network. Both devices need access to the host on TCP 3100. If the page only loads on the host, ask IT whether the devices can communicate and whether that port is allowed. The same Wi-Fi name doesn't guarantee access.

HTTP is unencrypted. On shared networks use a school-approved certificate valid for the host IP. Set `$env:CHESS_CERT` and `$env:CHESS_KEY` to the certificate and private key file paths in PowerShell before starting. Keep the key outside both repos. Use the printed HTTPS address.

Refresh in the same tab to reconnect. Closing the tab can lose your seat. Games expire after two hours without a move and disappear when the server stops.

Run `bun test` in Chess-server to check the rules and room access.

## School tournament

Click **Host tournament**, enter your name and pick 1–9 rounds, 2–32 players, minutes per player and seconds added after each move. The host plays too. For a short break try 3 rounds at 3 minutes each with no increment. Allow about 20 minutes plus setup.

Share the link, code or QR from the lobby. Everyone needs to reach the host address. A QR pointing to 127.0.0.1 only works on the host. Use nicknames, keep your tab open and click **Start tournament** once everyone has joined.

The first round is random. Later rounds pair similar scores and try to avoid rematches. A win or bye earns 1 point, a draw earns ½. Tied players share a rank. Byes rotate. The next round starts 10 seconds after all boards finish.

Clocks keep running if you disconnect. Refresh the same tab to return. Use **Resign** to concede a game and stay in the tournament. The server keeps standings in memory, so save the final scores before stopping it.
