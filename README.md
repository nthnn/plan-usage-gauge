# Plan Usage Gauge

[![Build status](https://github.com/nthnn/gnome-claude-gauge/actions/workflows/build.yml/badge.svg)](https://github.com/nthnn/gnome-claude-gauge/actions/workflows/build.yml)

A GNOME Shell extension that shows how much of your Claude plan limits you have used, for the account that is
logged in to the **Claude Code CLI**.

- A small icon in the top bar. It is **greyed out while nobody is logged in** and tinted amber (75%+) or red (90%+)
  as the highest limit fills up. An optional percentage can sit next to it.
- Click it for a dropdown with the **5-hour limit**, the **weekly limit (all models)** and the **Fable weekly
  limit** (only when your plan reports one), each with a bar, the percentage and when it resets.
- Plan badge (for example "Max 5×"), account e-mail, a refresh button, and a link to the usage page.

![Plan Usage Gauge: normal usage, logged out, and near the limits](assets/screenshot.png)

## Installation

The extension targets GNOME Shell 46–51 (see [Compatibility](#compatibility)).

### Download the build

Every push to `main` runs the [Build workflow](https://github.com/nthnn/gnome-claude-gauge/actions/workflows/build.yml).
It tests the code and uploads the finished extension bundle as an artifact.

1. Open the latest successful run and download `plan-usage-gauge.shell-extension.zip` from its **Artifacts**
   section.
2. Install it:

   ```sh
   gnome-extensions install --force plan-usage-gauge.shell-extension.zip
   ```

3. Log out and back in. On Wayland the Shell can't be restarted in place; on X11 press Alt+F2, type `r`, Enter.
4. Enable it:

   ```sh
   gnome-extensions enable plan-usage-gauge@local
   ```

Preferences: `gnome-extensions prefs plan-usage-gauge@local`.

### Build from source

This needs the `gnome-extensions` tool that ships with GNOME Shell.

```sh
git clone https://github.com/nthnn/gnome-claude-gauge.git
cd gnome-claude-gauge
mkdir -p dist
gnome-extensions pack --force --out-dir=dist \
  --extra-source=lib --extra-source=ui --extra-source=icons \
  --schema=schemas/org.gnome.shell.extensions.plan-usage-gauge.gschema.xml \
  extension/plan-usage-gauge@local
gnome-extensions install --force dist/plan-usage-gauge@local.shell-extension.zip
```

Then log out and back in and enable the extension as above.

## How it works

Claude Code keeps its login in `~/.claude/.credentials.json`. The extension watches that file, so the icon greys
out when you `/logout` and lights up again after `/login`, without polling. While a login exists it asks Anthropic
for your usage every 5 minutes with a single read-only request:

`GET https://api.anthropic.com/api/oauth/usage`

This is the endpoint behind Claude Code's `/usage` command. It is **undocumented** and may change or disappear,
in which case the dropdown shows what went wrong instead of numbers.

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| Show the highest usage next to the icon | off | The icon tint works either way. |
| Refresh interval | 5 min | Minimum 3. The endpoint is rate-limited. |
| Claude Code config directory | empty | Empty means `$CLAUDE_CONFIG_DIR`, else `~/.claude`. Set it if you export `CLAUDE_CONFIG_DIR` in a shell profile the desktop session doesn't read. |

## Your icon

The bundled icon is a generic terminal glyph, not Anthropic's. To use your own, put one of these in
`~/.config/plan-usage-gauge/` (first match wins) and disable/enable the extension:

1. `icon-symbolic.svg` – single-colour; the Shell theme recolours it like other top-bar icons
2. `icon.svg`
3. `icon.png`

Whatever icon you use is dimmed and desaturated when logged out. The amber/red tint only applies to symbolic
icons (option 1); a full-colour icon keeps its own colours.

## Privacy and terms — please read

- The extension reads the OAuth access token from the credentials file and sends it only to
  `api.anthropic.com`, only to fetch usage. The address is fixed in the code and cannot be configured.
- The token is held in memory for one request. It is not stored, logged or refreshed, and the credentials file is
  never written. An expired token is not sent; Claude Code renews it the next time it runs.
- The extension makes **no model requests** and identifies itself honestly (`plan-usage-gauge-gnome-extension`).
- Anthropic's terms restrict using subscription OAuth tokens outside its own apps
  (see <https://code.claude.com/docs/en/legal-and-compliance>). This extension only reads usage, but whether that
  is acceptable for you is your decision. If you'd rather not, don't install it.
- The name "Plan Usage Gauge" is deliberately neutral. It is not affiliated with or endorsed by Anthropic.

## Limitations

- Only subscription logins (`/login` with a Claude account) are covered. An `ANTHROPIC_API_KEY` or Console login
  has no plan limits and shows as "not logged in". Tokens from `claude setup-token` lack the `user:profile` scope
  the endpoint needs; the dropdown tells you to run `/login`.
- The usage endpoint answers HTTP 429 often. After a 429 the extension backs off for 5, 10, 20, then 30 minutes
  (or the server's `Retry-After`, if longer), keeps showing the last good numbers, and says so. Opening the
  dropdown only refreshes if the last request is over 3 minutes old. The refresh button works at most once a
  minute and can override a back-off, so use it sparingly while rate-limited.
- Enterprise or other plans may report no limits; the dropdown then says so.
- Linux only (it reads the Linux credentials file). The macOS keychain is not supported.

## Compatibility

`metadata.json` declares GNOME Shell 46–51. **It has only been run on GNOME Shell 46.2.** For 47–51 the code
follows the published porting guides (no deprecated or removed APIs in use) but has not been executed there. If
your Shell is newer than 51, add its major version to `shell-version` in `metadata.json` and test.

## Troubleshooting

```sh
gnome-extensions info plan-usage-gauge@local        # state should be ACTIVE
journalctl -f -o cat /usr/bin/gnome-shell           # live Shell log; look for "plan-usage-gauge"
```

- Icon missing after install: log out and in again, then `gnome-extensions enable plan-usage-gauge@local`.
- Greyed out although you use Claude Code: check that `~/.claude/.credentials.json` exists, or set the config
  directory in the preferences.
- "Anthropic is rate-limiting usage requests": expected now and then; it retries by itself.
