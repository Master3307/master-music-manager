# Downloads through a proxy

Sites like YouTube slow down or block a server that asks for a lot from one internet address ("HTTP 429", "Sign in to confirm you're not a bot"). Master Music Manager can send its downloaders (yt-dlp and spotDL) out through **a proxy**: another address, such as your home connection, a VPN, or a list of proxies. If a download is blocked, it tries the next proxy by itself.

It is in **Settings → Downloads → Proxy and gentleness**, or in a terminal: `mmm proxy`.

| Setting | What it does |
|---|---|
| Proxies | One per line: `socks5://host:1080`, `socks5://user:password@host:1080`, `http://host:8080`. Passwords are stored encrypted. |
| Take turns / first one only | With several proxies: spread the load, or keep the first and use the others only when it is blocked. |
| Be gentle | Pauses between requests and one song at a time. Slower, and much less likely to be flagged. |
| Test | Shows the address sites will see through the proxy, next to the server's own. |

Also useful: your YouTube login (Settings → Downloads → YouTube cookies) removes most "not a bot" blocks.

## The easy ways to get a proxy

### 1. A machine at home (a PC or a small Proxmox container)

Your home connection looks like a person to sites; a data-centre address does not. On the machine **at home**, run:

```bash
curl -fsSL https://raw.githubusercontent.com/Master3307/master-music-manager/master/scripts/proxy-server.sh | sudo bash
```

(or, where Master Music Manager is installed there, `sudo mmm proxy server`). It installs a tiny SOCKS5 server, protects it with a made-up password and prints a line like `socks5://mmm:Abc123…@192.168.1.20:1080`. Paste that into the page, or run `mmm proxy set socks5://…`.

Keep that port closed to the internet: only the machine that runs Master Music Manager should reach it. If that machine is not on your home network, join the two with Tailscale or WireGuard (below), or reach the proxy through ssh.

**Windows or macOS** (no script): from the machine that runs Master Music Manager, keep an ssh tunnel open to the home PC:

```bash
ssh -N -D 127.0.0.1:1080 you@home-pc        # then use  socks5://127.0.0.1:1080
```

(`autossh` or a systemd service keeps it alive.)

### 2. Proxmox container

1. Create a small container at home (Debian 12, 1 core, 256 MB, 2 GB disk is plenty): **Create CT**, template `debian-12-standard`.
2. Open its console and run the one-line command above.
3. Use the line it prints. If Master Music Manager runs in another container on the same Proxmox, the address is the proxy container's IP (`ip a`).
4. Optional: for a different address than your home line, route the container through a VPN (WireGuard) and nothing else changes.

### 3. Tailscale exit node (works when the app runs elsewhere, e.g. a VPS)

On the home machine: `sudo tailscale up --advertise-exit-node` (and approve it in the Tailscale admin page). On the machine with Master Music Manager, run Tailscale without changing the whole machine's route:

```bash
sudo tailscaled --tun=userspace-networking --socks5-server=localhost:1055 &
sudo tailscale up
sudo tailscale set --exit-node=<home-machine-name>
```

and use `socks5://127.0.0.1:1055`.

### 4. A VPN with a SOCKS5 address

Many VPNs publish one (Mullvad, Proton and others): paste it as it is.

### 5. A list of proxies

Paste several lines. With "take turns" they share the load; a blocked one rests for ten minutes.

> Tor is not a good fit: YouTube blocks its exit nodes.

## Check that it works

- The **Test** button (or `mmm proxy test`) shows the address through the proxy. If it is the same as the server's own, nothing changed.
- A download log says "Blocked through …; trying another proxy" when it switches.

## Please

Only download what you are allowed to, and don't put an open proxy on the internet: people use them for things you won't like.
