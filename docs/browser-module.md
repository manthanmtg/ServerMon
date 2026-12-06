# Browser module

The Browser module opens a temporary, administrator-only Chromium session on the ServerMon host. Web traffic originates from that host, including access to services on its private network. Install Chromium or Google Chrome on the host, or set `SERVERMON_CHROMIUM_PATH` to its executable and restart ServerMon.

On Linux, when ServerMon runs as root, Chromium runs as the unprivileged `nobody` account through `/usr/sbin/runuser`. Set `SERVERMON_BROWSER_USER` to another existing unprivileged system account if needed. Chromium's sandbox remains enabled; the host must support it. Sessions close when ended, when the page is closed, or after ten minutes without requests. Browser state is temporary and does not survive a restart.

Ubuntu's Snap Chromium launcher cannot run as `nobody`. Use a non-Snap Chromium executable accessible to the browser user and set `SERVERMON_CHROMIUM_PATH` to it. On Ubuntu systems restricting unprivileged user namespaces, the executable may also need an AppArmor profile permitting `userns`; keep Chromium's sandbox enabled. Maintain and update this browser installation independently of ServerMon.

The initial version provides one browser page per session, basic navigation, clicking, scrolling, and typing. Downloads, pop-up windows, audio, and persistent profiles are not supported. The remote view is refreshed periodically, so it will feel slower than a local browser.
