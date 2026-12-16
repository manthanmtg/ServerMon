# Browser module

The Browser module opens a temporary, administrator-only Chromium session on the ServerMon host. Web traffic originates from that host, including access to services on its private network. If Chromium is missing, select **Install Chromium** after starting the browser. ServerMon downloads Playwright’s Chromium build and FFmpeg, checks for the executable, then retries the original address. The download requires outbound access and a writable cache. Linux services running as root use `/var/lib/servermon-browser` so the unprivileged browser can read the files. For non-root Linux installs, ServerMon uses the service-owned `/var/lib/servermon/bin/chromium` directory when its parent exists, so the service account needs no home directory. An explicit `PLAYWRIGHT_BROWSERS_PATH` takes precedence for non-root services. Other installations use the default Playwright cache. A Playwright upgrade may require another download.

The installer leaves OS packages and sandbox settings unchanged. Install missing system libraries separately. For manual setup, install Chromium or Google Chrome on the host, set `SERVERMON_CHROMIUM_PATH` to its executable and restart ServerMon.

On Linux, when ServerMon runs as root, Chromium runs as the unprivileged `nobody` account through `/usr/sbin/runuser`. Set `SERVERMON_BROWSER_USER` to another existing unprivileged system account if needed. Chromium's sandbox remains enabled; the host must support it. Sessions close when ended, when the page is closed, or after ten minutes without requests. Browser state is temporary and does not survive a restart.

Ubuntu's Snap Chromium launcher cannot run as `nobody`. Use a non-Snap Chromium executable accessible to the browser user and set `SERVERMON_CHROMIUM_PATH` to it. On Ubuntu systems restricting unprivileged user namespaces, the executable may also need an AppArmor profile permitting `userns`; keep Chromium's sandbox enabled. Maintain and update this browser installation independently of ServerMon.

Enter a starting address or leave it blank. Sessions started on screens narrower than 640 pixels use a 390 × 680 viewport. Other sessions use 1280 × 800. The viewport stays fixed until the session ends.

- Click or tap a field before typing or pasting. On phones, tap the keyboard button, type the text, then tap **Send**. **Enter** sends the Return key.
- Use the mouse wheel or swipe in the fitted view to scroll the remote page. Switch to **Actual size** to pan around the image on a small screen.
- Press Escape to release keyboard focus. The remote page also receives Escape.
- Ordinary HTTP and HTTPS links targeting a new tab open in the same page. Scripted pop-ups, downloads, audio, and persistent profiles are unsupported.

The view uses periodic screenshots and refreshes after input. Background tabs pause polling, so a hidden session can expire after ten minutes.
