# Locking Kairos in

Kairos's password stops impulses. It can't stop someone who controls the browser: they can remove the extension, open a private window, or use another browser. If you want Kairos to hold even then, for yourself or someone in your care, the browser's **policies** can install it so it can't be removed or turned off.

This guide is for the person who will hold the computer's administrator password. **That person should not be the one Kairos is for.** Anyone with administrator rights can undo every step here. Keep that password with a spouse, parent, friend or accountability partner, and use a standard (non-administrator) account day to day.

## The easy way

If your Kairos has it, open Settings → General → Security → **Lock Kairos in**. Choose the browsers and the protections, and Kairos makes the file for your computer: a `.reg` file for Windows, a configuration profile for macOS, or a script for Linux. The file is made on your computer and sent nowhere. The sections below say how to use each one, and show exactly what it contains.

**Kairos Locker**, a small app for Windows and Linux that does this in a few clicks and checks the result, is planned (see the [roadmap](https://kairosblocker.com/roadmap.html)).

Every step needs administrator rights, and takes effect when the browser restarts. Check the result on `chrome://policy`, `edge://policy`, `brave://policy` or `about:policies`. The browser will also say it is "managed by your organization": that's how browsers show that policies are on.

## What each step does

| Policy | Effect |
|---|---|
| Force-install Kairos | Kairos is installed in every profile and every account on the computer, and can't be removed or turned off. |
| Turn off private windows | Private windows (and Brave's Tor windows) can't be opened. |
| Turn off developer tools | Nobody can open the developer tools to edit Kairos's stored settings. This also stops anyone using them to learn web development on this computer, so decide whether you want it. |
| Turn off guest mode and new profiles (Chrome, Edge, Brave) | Nobody can browse in a guest window, and nobody can add a profile. (Profiles made anyway still get Kairos, but a fresh one with no password.) |
| Turn off Troubleshoot Mode, `about:config` and the profile manager (Firefox) | Troubleshoot Mode starts Firefox with every extension off; `about:config` can change how Firefox works. |

**What this can't stop.** Someone technical can make Chrome, Edge or Brave start with every extension off, Kairos included, without the administrator password. We know of no browser policy that prevents it. Kairos Locker's **guard** closes a browser that runs that way; the files from Kairos's settings can't. In Chrome, doing it once also erases Kairos's password and settings. Kairos comes back later, as if newly installed. If Kairos ever asks you to create a password again, this may be why. (With a password set in Kairos Locker, Kairos comes back locked instead.) Family-safe DNS set for the whole computer or on your [router](ROUTER_AND_TV.md) keeps blocking adult sites even then.

Kairos's IDs:

| Browser | ID | Update URL |
|---|---|---|
| Chrome, Brave | `jfgfnaajlfliffbgoonabobnpghkkknp` | `https://clients2.google.com/service/update2/crx` |
| Edge | `gnejdmmphcmlonfchikkonagphnfhakl` | `https://edge.microsoft.com/extensionwebstorebase/v1/crx` |
| Firefox | `kairos@rileyeldridge.com` | `https://addons.mozilla.org/firefox/downloads/latest/kairos@rileyeldridge.com/latest.xpi` |

To leave a protection out, delete its lines from the examples below (the force-install lines are the ones that lock Kairos in; keep those).

## Windows

Save this as `kairos-lock-in.reg`, double-click it, and accept. It sets the policies for Chrome, Edge, Brave and Firefox; a browser that isn't installed ignores its part. Firefox reads these registry policies too, including a portable copy of Firefox.

<!-- lockin:reg -->
```reg
Windows Registry Editor Version 5.00

; Chrome
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome]
"IncognitoModeAvailability"=dword:00000001
"DeveloperToolsAvailability"=dword:00000002
"BrowserGuestModeEnabled"=dword:00000000
"BrowserAddPersonEnabled"=dword:00000000

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist]
"1"="jfgfnaajlfliffbgoonabobnpghkkknp;https://clients2.google.com/service/update2/crx"

; Edge
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge]
"InPrivateModeAvailability"=dword:00000001
"DeveloperToolsAvailability"=dword:00000002
"BrowserGuestModeEnabled"=dword:00000000
"BrowserAddProfileEnabled"=dword:00000000

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist]
"1"="gnejdmmphcmlonfchikkonagphnfhakl;https://edge.microsoft.com/extensionwebstorebase/v1/crx"

; Brave
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\BraveSoftware\Brave]
"IncognitoModeAvailability"=dword:00000001
"TorDisabled"=dword:00000001
"DeveloperToolsAvailability"=dword:00000002
"BrowserGuestModeEnabled"=dword:00000000
"BrowserAddPersonEnabled"=dword:00000000

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\BraveSoftware\Brave\ExtensionInstallForcelist]
"1"="jfgfnaajlfliffbgoonabobnpghkkknp;https://clients2.google.com/service/update2/crx"

; Firefox
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox]
"DisablePrivateBrowsing"=dword:00000001
"DisableDeveloperTools"=dword:00000001
"BlockAboutConfig"=dword:00000001
"BlockAboutProfiles"=dword:00000001
"DisableSafeMode"=dword:00000001

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox\ExtensionSettings\kairos@rileyeldridge.com]
"installation_mode"="force_installed"
"install_url"="https://addons.mozilla.org/firefox/downloads/latest/kairos@rileyeldridge.com/latest.xpi"
"private_browsing"=dword:00000001

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox\Preferences\extensions.webextensions.restrictedDomains]
"Value"="accounts-static.cdn.mozilla.net,accounts.firefox.com,addons.cdn.mozilla.net,addons.mozilla.org,api.accounts.firefox.com,content.cdn.mozilla.net,discovery.addons.mozilla.org,oauth.accounts.firefox.com,profile.accounts.firefox.com,support.mozilla.org,sync.services.mozilla.com"
"Status"="locked"

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox\Preferences\extensions.quarantineIgnoredByUser.kairos@rileyeldridge.com]
"Value"=dword:00000001
"Status"="locked"
```

If the computer already force-installs other extensions, Kairos's entry `"1"` would replace the first of them: change it to the next free number instead, here **and in the undo file**.

To undo it, save this as `kairos-undo.reg` and double-click it. It removes every value named in the first file, including one that was there before under the same name.

<!-- lockin:undo-reg -->
```reg
Windows Registry Editor Version 5.00

; Chrome
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome]
"IncognitoModeAvailability"=-
"DeveloperToolsAvailability"=-
"BrowserGuestModeEnabled"=-
"BrowserAddPersonEnabled"=-

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist]
"1"=-

; Edge
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge]
"InPrivateModeAvailability"=-
"DeveloperToolsAvailability"=-
"BrowserGuestModeEnabled"=-
"BrowserAddProfileEnabled"=-

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist]
"1"=-

; Brave
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\BraveSoftware\Brave]
"IncognitoModeAvailability"=-
"TorDisabled"=-
"DeveloperToolsAvailability"=-
"BrowserGuestModeEnabled"=-
"BrowserAddPersonEnabled"=-

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\BraveSoftware\Brave\ExtensionInstallForcelist]
"1"=-

; Firefox
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox]
"DisablePrivateBrowsing"=-
"DisableDeveloperTools"=-
"BlockAboutConfig"=-
"BlockAboutProfiles"=-
"DisableSafeMode"=-

[-HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox\ExtensionSettings\kairos@rileyeldridge.com]

[-HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox\Preferences\extensions.webextensions.restrictedDomains]

[-HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Mozilla\Firefox\Preferences\extensions.quarantineIgnoredByUser.kairos@rileyeldridge.com]
```

On a Windows computer that isn't joined to a work domain, Chrome and Edge force-install only extensions from their own stores. Kairos is in both, so that's allowed.

If the computer uses **Microsoft Family Safety** with "Filter inappropriate websites" on, Family Safety blocks every browser except Edge until you allow them in Family Safety.

## macOS

Chrome, Edge, Brave and Firefox read policies from a **configuration profile** (a `.mobileconfig` file); settings written with `defaults write` aren't enforced. **Lock Kairos in** in Kairos's settings makes the profile. To install it:

1. Open the downloaded `kairos-lock-in.mobileconfig`. macOS says the profile was downloaded.
2. Open System Settings → General → **Device Management** (on older versions, Privacy & Security → **Profiles**).
3. Double-click **Kairos Lock-in**, choose **Install**, and enter the administrator password. System Settings shows it as "Unverified" because it isn't signed; that's expected.
4. Restart the browsers.

To undo it, select **Kairos Lock-in** there and remove it (this needs the administrator password).

You can also build the profile yourself with Apple Configurator or [iMazing Profile Editor](https://imazing.com/profile-editor) (free), with the policies above for the `com.google.Chrome`, `com.microsoft.Edge`, `com.brave.Browser` and `org.mozilla.firefox` domains (Firefox also needs `EnterprisePoliciesEnabled` set to true).

## Linux

**Lock Kairos in** in Kairos's settings makes a script that writes the files below. Run it with `sudo sh kairos-lock-in.sh`, and undo it with `sudo sh kairos-lock-in.sh --undo`.

By hand: create the file with the policies, for example `/etc/opt/chrome/policies/managed/kairos.json` for Chrome:

<!-- lockin:chrome-linux -->
```json
{
  "ExtensionInstallForcelist": [
    "jfgfnaajlfliffbgoonabobnpghkkknp;https://clients2.google.com/service/update2/crx"
  ],
  "IncognitoModeAvailability": 1,
  "DeveloperToolsAvailability": 2,
  "BrowserGuestModeEnabled": false,
  "BrowserAddPersonEnabled": false
}
```

Chromium reads `/etc/chromium/policies/managed/` (Ubuntu's Chromium: `/etc/chromium-browser/policies/managed/`), Brave `/etc/brave/policies/managed/` (with `"TorDisabled": true` to turn off Tor windows), and Edge `/etc/opt/edge/policies/managed/` (with Edge's ID and policy names from the Windows example). The folder must be owned by root and not writable by other users.

Firefox reads `/etc/firefox/policies/policies.json` (the Snap and the distribution packages too):

<!-- lockin:firefox -->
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
    "Preferences": {
      "extensions.webextensions.restrictedDomains": {
        "Value": "accounts-static.cdn.mozilla.net,accounts.firefox.com,addons.cdn.mozilla.net,addons.mozilla.org,api.accounts.firefox.com,content.cdn.mozilla.net,discovery.addons.mozilla.org,oauth.accounts.firefox.com,profile.accounts.firefox.com,support.mozilla.org,sync.services.mozilla.com",
        "Status": "locked"
      },
      "extensions.quarantineIgnoredByUser.kairos@rileyeldridge.com": {
        "Value": true,
        "Status": "locked"
      }
    },
    "DisablePrivateBrowsing": true,
    "DisableDeveloperTools": true,
    "BlockAboutConfig": true,
    "BlockAboutProfiles": true,
    "DisableSafeMode": true
  }
}
```

If `policies.json` already exists, add these policies to it instead of replacing it (the script does this for you, and keeps the old file as `policies.json.kairos-backup`).

Browsers installed as a **Flatpak** can't see these folders. Firefox's Flatpak reads `/var/lib/flatpak/extension/org.mozilla.firefox.systemconfig/<arch>/stable/policies/policies.json` instead; for Chrome, Chromium and Brave from Flatpak, use the distribution's package.

## Firefox on Windows and macOS without the registry or a profile

Firefox also reads a `policies.json` file (the example above) in a `distribution` folder next to the Firefox program:

- **Windows:** `C:\Program Files\Mozilla Firefox\distribution\policies.json` (registry policies win where both set the same policy)
- **macOS:** `/Applications/Firefox.app/Contents/Resources/distribution/policies.json` (a Firefox update or reinstall can replace this folder; the configuration profile is sturdier)

`private_browsing` lets Kairos run in private windows, for Firefox versions where private windows stay on. Remove `DisablePrivateBrowsing` if you'd rather keep private windows with Kairos in them.

## Other browsers and other ways around

- **Other browsers.** Policies apply to one browser at a time. Remove other browsers, or block them with the operating system's parental controls: Microsoft Family Safety on Windows, Screen Time on macOS.
- **A second layer: family-safe DNS.** Set the computer's or router's DNS to a filtering service, such as Cloudflare for Families (`1.1.1.3` and `1.0.0.3`) or CleanBrowsing's Family filter. It blocks explicit sites in every app and browser on that network, with or without Kairos. On the router, it covers every device at home. See [Beyond the browser: your router and TV](ROUTER_AND_TV.md) for the steps.
- **The clock.** A reset started from Kairos's lock screen waits 24 hours by the computer's clock. Changing the clock needs administrator rights, which is one more reason to keep them with someone else.

## Undoing it

Use the undo file, script or profile removal above, or delete the policy files or registry keys by hand, and restart the browser.

Chrome, Edge and Brave usually remove an extension they installed by policy once the policy is gone, and its settings with it; Firefox may keep it as an ordinary extension. To keep Kairos's settings, export them first (Settings → General → Backup → **Export settings**), then reinstall Kairos from the store and import them.
