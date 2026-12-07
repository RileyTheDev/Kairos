# Locking Kairos in

Kairos's password stops impulses. It can't stop someone who controls the browser: they can remove the extension, open a private window, or use another browser. If you want Kairos to hold even then, for yourself or someone in your care, the browser's **policies** can install it so it can't be removed or turned off.

This guide is for the person who will hold the computer's administrator password. **That person should not be the one Kairos is for.** Anyone with administrator rights can undo every step here. Keep that password with a spouse, parent, friend or accountability partner, and use a standard (non-administrator) account day to day.

A setup helper that does this in a few clicks is planned (see the [roadmap](https://kairosblocker.com/roadmap.html)). Until then, every step needs administrator rights, and each takes effect when the browser restarts. Check the result on `chrome://policy`, `edge://policy` or `about:policies`.

## What each step does

| Policy | Effect |
|---|---|
| Force-install Kairos | Kairos is installed in every profile and can't be removed or turned off. |
| Turn off private windows | Private windows can't be opened. Kairos's filtering doesn't apply in them unless it's allowed there. |
| Turn off developer tools | Nobody can open the developer tools to edit Kairos's stored settings. |
| Turn off guest mode and new profiles (Chrome, Edge) | Nobody can browse in a profile without Kairos. |

Kairos's IDs:

| Browser | ID | Update URL |
|---|---|---|
| Chrome | `jfgfnaajlfliffbgoonabobnpghkkknp` | `https://clients2.google.com/service/update2/crx` |
| Edge | `gnejdmmphcmlonfchikkonagphnfhakl` | `https://edge.microsoft.com/extensionwebstorebase/v1/crx` |
| Firefox | `kairos@rileyeldridge.com` | `https://addons.mozilla.org/firefox/downloads/latest/kairos@rileyeldridge.com/latest.xpi` |

## Chrome and Edge

### Windows

Save this as `kairos-lock-in.reg`, double-click it, and accept. It sets the policies for both Chrome and Edge; a browser that isn't installed ignores its part.

```reg
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist]
"1"="jfgfnaajlfliffbgoonabobnpghkkknp;https://clients2.google.com/service/update2/crx"

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome]
"IncognitoModeAvailability"=dword:00000001
"DeveloperToolsAvailability"=dword:00000002
"BrowserGuestModeEnabled"=dword:00000000
"BrowserAddPersonEnabled"=dword:00000000

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist]
"1"="gnejdmmphcmlonfchikkonagphnfhakl;https://edge.microsoft.com/extensionwebstorebase/v1/crx"

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge]
"InPrivateModeAvailability"=dword:00000001
"DeveloperToolsAvailability"=dword:00000002
"BrowserGuestModeEnabled"=dword:00000000
"BrowserAddProfileEnabled"=dword:00000000
```

To undo it, delete those keys in the Registry Editor (`regedit`).

On a Windows computer that isn't joined to a work domain, Chrome and Edge apply most policies, but some (force-installing an extension from outside the store) are limited. Kairos is installed from the Chrome Web Store and Edge Add-ons, which is allowed.

### macOS

Chrome and Edge read policies only from a **configuration profile** (`.mobileconfig`), installed in System Settings → Privacy & Security → Profiles. Settings written with `defaults write` aren't enforced. Create the profile with Apple's Configurator or a tool like [iMazing Profile Editor](https://imazing.com/profile-editor) (free), with the policies above for the `com.google.Chrome` and `com.microsoft.Edge` domains.

### Linux

Create the file with the policies, for example `/etc/opt/chrome/policies/managed/kairos.json` for Chrome:

```json
{
  "ExtensionInstallForcelist": ["jfgfnaajlfliffbgoonabobnpghkkknp;https://clients2.google.com/service/update2/crx"],
  "IncognitoModeAvailability": 1,
  "DeveloperToolsAvailability": 2,
  "BrowserGuestModeEnabled": false,
  "BrowserAddPersonEnabled": false
}
```

Chromium reads `/etc/chromium/policies/managed/`, and Edge reads `/etc/opt/edge/policies/managed/` (with Edge's ID and policy names from the Windows example). The folder must be owned by root and not writable by other users.

## Firefox

Firefox reads a `policies.json` file in a `distribution` folder next to the Firefox program:

- **Windows:** `C:\Program Files\Mozilla Firefox\distribution\policies.json`
- **macOS:** `/Applications/Firefox.app/Contents/Resources/distribution/policies.json` (a Firefox update can replace this folder; check `about:policies` after updates, or use a configuration profile)
- **Linux:** `/etc/firefox/policies/policies.json`

```json
{
  "policies": {
    "ExtensionSettings": {
      "kairos@rileyeldridge.com": {
        "installation_mode": "force_installed",
        "install_url": "https://addons.mozilla.org/firefox/downloads/latest/kairos@rileyeldridge.com/latest.xpi",
        "private_browsing": true
      }
    },
    "DisablePrivateBrowsing": true,
    "DisableDeveloperTools": true,
    "BlockAboutConfig": true,
    "BlockAboutProfiles": true
  }
}
```

`private_browsing` lets Kairos run in private windows, for Firefox versions where private windows stay on. Remove `DisablePrivateBrowsing` if you'd rather keep private windows with Kairos in them.

## Other browsers and other ways around

- **Other browsers.** Policies apply to one browser at a time. Remove other browsers, or block them with the operating system's parental controls: Microsoft Family Safety on Windows, Screen Time on macOS.
- **A second layer: family-safe DNS.** Set the computer's or router's DNS to a filtering service, such as Cloudflare for Families (`1.1.1.3` and `1.0.0.3`) or CleanBrowsing's Family filter. It blocks explicit sites in every app and browser on that network, with or without Kairos. On the router, it covers every device at home. See [Beyond the browser: your router and TV](ROUTER_AND_TV.md) for the steps.
- **The clock.** A reset started from Kairos's lock screen waits 24 hours by the computer's clock. Changing the clock needs administrator rights, which is one more reason to keep them with someone else.

## Undoing it

Delete the policy file or registry keys and restart the browser. Kairos stays installed, as an ordinary extension that can be removed.
