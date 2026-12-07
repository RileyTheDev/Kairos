# Beyond the browser: your router and TV

Kairos works inside your web browser. Phones, game consoles, smart TVs and other apps on your network aren't covered by it. This guide covers two things that are: a filtering DNS service on your router, and the parental controls built into TVs and streaming apps.

## A filtering DNS service on your router

Every device asks a DNS server to find each website's address. A filtering DNS service refuses to find adult websites. Set it on your router, and it covers every device on your home Wi-Fi, guests' phones included.

Free family filters:

| Service | Addresses | Blocks |
|---|---|---|
| Cloudflare for Families | `1.1.1.3` and `1.0.0.3` | adult content and malware |
| CleanBrowsing Family | `185.228.168.168` and `185.228.169.168` | adult content, mixed content, proxies and VPNs; turns on safe search |
| OpenDNS FamilyShield | `208.67.222.123` and `208.67.220.123` | adult content |

### Setting it on the router

1. Open the router's settings: usually `192.168.0.1` or `192.168.1.1` in a browser, or the router maker's app. The address and password are often on a sticker on the router.
2. Find **DNS** in the internet (WAN) or local network (LAN, DHCP) settings. If both exist, set the local network one, so every device is told to use it.
3. Replace the DNS servers with the two addresses of the service you chose, and save.
4. Restart the devices, or turn their Wi-Fi off and on again, so they pick up the change.
5. Check: open an adult website from a phone on Wi-Fi. It should fail to load.

Change the router's own password if it's still the one on the sticker, and keep it with the person who holds the computer's administrator password (see the [lock-in guide](LOCK_IN.md)).

### What it doesn't cover

- **Mobile data.** A phone on its cellular connection doesn't use your router.
- **Encrypted DNS in browsers and apps.** Firefox, Chrome and Edge can send DNS over HTTPS to their own provider, which skips the router's setting. In each browser's settings, turn off secure DNS, or set it to the same filtering service (Cloudflare for Families: `https://family.cloudflare-dns.com/dns-query`; CleanBrowsing Family: `https://doh.cleanbrowsing.org/doh/family-filter/`). The lock-in guide's browser policies can fix this setting: `DnsOverHttpsMode` in Chrome and Edge, `DNSOverHTTPS` in Firefox.
- **VPNs and proxies**, which send everything around the router. CleanBrowsing's Family filter blocks many of them.

## Smart TVs and streaming boxes

A TV or streaming box uses the router's DNS like any other device. Its apps have their own controls too:

- **YouTube on a TV:** in the YouTube app, Settings → **Restricted Mode** → on. On a shared TV, a separate **YouTube Kids** profile is stricter.
- **Netflix:** on the Netflix website, Account → Profiles → a profile → **Viewing restrictions** sets the maturity rating, and **Profile lock** sets a PIN, so a child can't switch to an adult's profile.
- **The TV or box itself:** Roku, Fire TV, Google TV, Apple TV, and Samsung's and LG's smart TVs all have **parental controls** with a PIN in their settings. Use them to require the PIN for buying, for installing apps, and for content above a rating.

Kairos can't check or change any of these settings. Write down the PINs and keep them with the person who holds the router password.
