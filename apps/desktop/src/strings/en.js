// Kairos Locker's text, in English. One file per language (the extension's
// Stage L conventions); app.js reads every string from here.

export default {
  steps: ['Welcome', 'Accounts', 'Browsers', 'Protections', 'Review', 'Done'],

  back: 'Back',
  continue: 'Continue',
  close: 'Close',
  tryAgain: 'Try again',

  welcome: {
    title: 'Lock Kairos in',
    body: 'Kairos Locker stops Kairos being removed or switched off from inside this computer’s browsers. Kairos works without it; use it if Kairos is for someone in your care, or if you want someone else to hold the key.',
    password: 'You’ll need the computer’s administrator password.',
    what: 'What exactly does it change?',
    whatBody: 'It sets your browsers’ own policies, the settings organizations use to manage browsers: Kairos is installed from your browser’s store and can’t be removed or turned off, and the protections you choose are switched on. Only an administrator can change these policies. They can’t stop someone starting Chrome, Edge or Brave with a special command that turns every extension off; family-safe DNS still blocks adult sites then. Kairos Locker doesn’t run in the background, collects nothing, and changes nothing else unless you also choose family-safe DNS, which changes how this computer looks up websites. Undo removes exactly what it set.',
    other: browsers => `Policies are already set for ${browsers}, by an organization, another program or a lock-in file from Kairos’s settings. Kairos Locker adds Kairos’s policies beside them and never removes theirs. If an organization manages this computer, ask its administrator to add Kairos instead.`,
    start: 'Get started',
  },

  accounts: {
    title: 'Who holds the password',
    body: 'Kairos stays locked in for everyone who uses this computer, but an administrator can undo it. Whoever Kairos is for should use a standard account, and someone else should keep the administrator password.',
    admin: 'Administrator',
    standard: 'Standard',
    you: 'you',
    adminWarning: name => `${name} is an administrator. From ${name}’s account, Kairos’s lock can be undone. Use a standard account for ${name} day to day.`,
    none: 'Kairos Locker couldn’t list this computer’s accounts.',
    howTo: {
      windows: 'To change an account: Settings → Accounts → Other users (or Family) → choose the account → Change account type.',
      linux: 'To change an account: your desktop’s Settings → Users, or remove it from the wheel or sudo group.',
    },
  },

  browsers: {
    title: 'Browsers',
    body: 'Choose the browsers to lock Kairos into.',
    found: 'Found on this computer',
    notFound: 'Not found from this account',
    notFoundHint: 'Choose it if someone else here uses it, or might install it.',
    notCovered: 'Not covered',
    notCoveredBody: 'Kairos Locker can’t lock Kairos into these browsers. Remove them, or block them with the computer’s parental controls.',
    pickOne: 'Choose at least one browser.',
  },

  protections: {
    title: 'Protections',
    body: 'Each one closes a way around Kairos. The recommended ones are already on.',
    devtoolsQuestion: 'Turn off developer tools?',
    devtoolsYes: 'Yes, turn them off',
    devtoolsNo: 'No, keep them',
    devtoolsMissing: 'Choose whether to turn off developer tools.',
    only: family => (family === 'firefox' ? 'Firefox' : 'Chrome, Edge and Brave'),
    always: 'Always on',
  },

  managed: {
    title: 'An organization manages this computer',
    body: 'Its administrators set the browsers’ policies, so Kairos Locker won’t change anything here.',
    give: 'To lock Kairos in, ask the computer’s administrator to add these settings:',
  },

  review: {
    title: 'Review',
    body: 'Kairos Locker will make these changes:',
    managed: 'Afterwards your browsers will say they’re managed by your organization (Chrome: “Managed by your organization”; Edge: “Your browser is managed by your organization”). That’s normal: it means the policies are on.',
    details: 'Show the technical details',
    apply: 'Lock Kairos in',
    note: {
      windows: 'Windows will ask for the administrator password next.',
      linux: 'Your computer will ask for the administrator password next.',
    },
  },

  working: {
    apply: 'Locking Kairos in…',
    remove: 'Undoing…',
    password: 'Waiting for the administrator password.',
  },

  done: {
    title: 'Kairos is locked in',
    restart: 'Restart your browsers now: policies apply when a browser starts. Kairos installs from the store within a few minutes.',
    open: names => `Open now: ${names}. Save anything you’re working on first.`,
    closeNow: 'Close them now',
    closing: 'Closing…',
    stillOpen: names => `Still open: ${names}. A page may be asking about unsaved work. Close it yourself, or try again.`,
    reopen: 'Open your browsers again: policies apply when a browser starts. Kairos installs from the store within a few minutes. Anyone else signed in to this computer should restart theirs too.',
    check: 'To check, open chrome://policy, edge://policy, brave://policy or about:policies.',
    next: 'Next steps',
    stepCopyKept: 'Open Kairos in each browser and check that your settings are there. If you change them later, export them again and choose the new file here, under Change protections.',
    steps: [
      'Open Kairos’s settings with the password you chose, and set them up the way you want. Then export them there (General → Backup), and add the file here under Change protections, so erasing Kairos’s data can’t undo your work.',
      'Give the administrator password to someone else to keep.',
      'For every device at home, also filter at your router:',
    ],
    leftAlone: 'These were changed by someone else since Kairos Locker set them, so they were left as they are:',
  },

  status: {
    title: 'Kairos is locked in',
    since: date => `Since ${date}.`,
    locked: 'Locked',
    changed: 'Changed outside Kairos Locker',
    protections: 'Protections',
    change: 'Change protections',
    undo: 'Undo…',
    log: 'What Kairos Locker has changed',
    olderVersion: v => `Set up with Kairos Locker ${v}.`,
  },

  undo: {
    title: 'Undoing it',
    body: 'Undo removes the policies Kairos Locker set and puts back what was there before. It asks for the administrator password.',
    firefox: 'Firefox keeps Kairos, with its password and settings, as an ordinary extension.',
    chromium: names => `${names} will remove Kairos and its settings. To keep them, first open Kairos’s settings → General → Backup and export them; then reinstall Kairos from the store and import them.`,
    restart: 'Restart your browsers afterwards.',
    restartNow: 'Restart your browsers now.',
    confirm: 'Undo',
    doneTitle: 'Kairos is no longer locked in',
  },

  failed: {
    cancelled: 'The administrator password wasn’t given, so nothing was changed.',
    apply: { title: 'Kairos couldn’t be locked in', cancelledTitle: 'Kairos wasn’t locked in' },
    remove: { title: 'The lock-in couldn’t be undone', cancelledTitle: 'Kairos is still locked in' },
  },

  error: {
    title: 'Something went wrong',
    status: 'Kairos Locker couldn’t read this computer’s current setup.',
  },

  password: {
    title: 'Kairos’s password',
    note: 'One password for Kairos in every browser you lock. It replaces any password already set there, and stays even if someone erases Kairos’s data or starts a new browser profile. Don’t use the computer’s administrator password.',
    keep: 'A password is set. Leave these empty to keep it, or type a new one.',
    first: 'Password',
    again: 'Password again',
    short: n => `Use at least ${n} characters for Kairos’s password.`,
    mismatch: 'The two passwords don’t match.',
    review: 'The new password, in every browser above',
    reviewKept: 'The password already set, unchanged',
  },

  settings: {
    title: 'Kairos’s settings',
    note: 'Without a copy of Kairos’s settings, someone who erases its data, or starts a new browser profile, puts them back to Default (your password stays). With one, Kairos comes back the way you set it up.',
    how: 'Set Kairos up in one browser, then use its settings → General → Backup → Export, and choose that file here. It’s used right away in every browser you lock. Anyone using this computer can read it, including blocked sites and your own words, but not the password. After changing Kairos later, choose a new file.',
    none: 'No copy is kept.',
    choose: 'Choose the settings file…',
    replace: 'Choose another file…',
    chosen: name => `Ready: ${name}`,
    ready: 'The new copy is ready.',
    kept: 'A copy is kept.',
    stop: 'Don’t keep a copy',
    stopped: 'The copy will be removed. Kairos’s settings in each browser stay as they are.',
    lock: 'Never allow less than this copy',
    lockNote: 'Kairos’s password can then make Kairos stricter, but loosening anything takes the administrator password and a new file here. It also stops someone putting looser settings in Kairos’s files.',
    review: 'The new copy replaces the settings in every browser above',
    reviewKept: 'A copy is kept in case Kairos’s data is erased',
    reviewLocked: 'Nothing looser than the copy is allowed',
    statusNone: 'Erasing Kairos’s data would put them back to Default. Choose Change protections to keep a copy.',
    notKept: 'Not kept',
    on: 'Kept',
  },

  guard: {
    title: 'The guard',
    label: 'Close a browser that runs without Kairos',
    note: 'Chrome, Edge and Brave can be started in ways that turn extensions off. If Kairos is missing from a locked browser, the guard shows a message at once and closes the browser 30 seconds later, unless Kairos starts first.',
    light: 'It’s a small background service that sleeps until a browser starts. It keeps no record of what anyone does and never uses the internet.',
    review: 'Closes a locked browser that runs without Kairos',
    firstRun: 'Extra time for a new browser',
    firstRunTime: m => (m ? `${m} minutes` : 'None'),
    firstRunNote: 'Browsers don’t start Kairos until their welcome pages are finished. Less time leaves less of a gap, but the browser may close on someone still setting it up.',
    firstRunReview: m => (m ? `Gives a new browser ${m} minutes for its welcome pages` : 'Gives a new browser no extra time for its welcome pages'),
    stopped: 'Not running',
  },

  dns: {
    title: 'Family-safe DNS',
    label: 'Use a family-safe DNS service',
    note: 'A second layer that also covers other browsers and apps on this computer: a DNS service that refuses to find adult websites.',
    noteBrowsers: 'A second layer in the browsers you lock: a DNS service that refuses to find adult websites.',
    choose: 'Which service?',
    privacy: 'Privacy policy',
    tradeoffs: [
      'The service you choose sees the name of every website this computer looks up, as your internet provider does now.',
      'Sign-in pages for hotel or airport Wi-Fi may not open, and a work VPN may stop finding its sites. To pause it, open Kairos Locker, choose Change protections and turn this off.',
      'An app that brings its own DNS or VPN can still get around it.',
    ],
    browsersOnly: 'Kairos Locker doesn’t recognize how this computer looks up websites, so other browsers and apps won’t be covered.',
    reviewComputer: name => `${name}, for the whole computer`,
    reviewBrowsers: name => `${name}, in the locked browsers only`,
    on: 'On',
  },

  update: {
    title: 'Updates',
    label: 'Check for Kairos Locker updates',
    note: 'Each time Kairos Locker opens, it downloads one small public file from GitHub that names the latest version. Nothing about you is sent, and nothing is installed for you. Kairos itself updates through your browsers either way.',
    version: v => `This is Kairos Locker ${v}.`,
    look: 'See all versions',
    current: 'You have the latest version.',
    newer: v => `Kairos Locker ${v} is available.`,
    get: 'Get it',
    failed: 'Kairos Locker couldn’t check for a newer version.',
    notSaved: 'That choice couldn’t be saved.',
  },

  links: {
    releasesUrl: 'https://github.com/RileyTheDev/Kairos/releases',
    guide: 'Lock-in guide',
    guideUrl: 'https://github.com/RileyTheDev/Kairos/blob/main/docs/LOCK_IN.md',
    router: 'Router guide',
    routerUrl: 'https://github.com/RileyTheDev/Kairos/blob/main/docs/ROUTER_AND_TV.md',
  },
};
