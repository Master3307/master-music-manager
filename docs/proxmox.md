# Proxmox

`proxmox/` holds the three files a community-scripts (Proxmox VE Helper-Scripts) entry needs: `ct/` (creates the container, and its `update` command), `install/` (what runs inside it) and `json/` (the website entry). They follow that project's layout and are meant to be submitted to its development repository (ProxmoxVE-Local / DevScripts) rather than run from here. **They have not been run against the real helper-script framework yet**, so expect a round of review changes.

- The service sets `MMM_MANAGED=Proxmox`: the in-app updater and `mmm update` then point at the container's own `update` command instead of replacing files themselves.
- Updating keeps `/var/lib/master-music-manager`, and applies what was taken out in Settings → Features again (see [features.md](features.md)).
- `MMM_FEATURES_OFF=midi,terminal` in the service file leaves features out from the first start.
- Music: mount your folder into the container (for example a bind mount at `/srv/music`) and add it as a library on the first visit.
- A WireGuard VPN for downloads goes in a second small container: see [proxy.md](proxy.md).
