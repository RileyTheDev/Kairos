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
    body: 'Kairos Locker installs Kairos in this computer’s browsers and stops people removing it or turning it off. Use it to set Kairos up for someone in your care, or for yourself with someone else keeping the password.',
    password: 'You’ll need this computer’s administrator password.',
    what: 'What does it change?',
    whatBody: 'It uses your browsers’ policies, the settings that schools and workplaces use to manage browsers. They install Kairos from each browser’s store, give it the password you choose, and turn on the protections you pick. If you leave the guard on, a small background service closes a browser that runs without Kairos. If you turn on family-safe DNS, it also changes how this computer looks up websites. Kairos Locker collects nothing, and you can undo all of it here.',
    other: browsers => `Policies are already set for ${browsers}, by an organization, another program or a file from Kairos’s settings. Kairos Locker leaves those in place and adds its own. If an organization manages this computer, ask its administrator to add Kairos instead.`,
    start: 'Get started',
  },

  accounts: {
    title: 'Who can undo this',
    body: 'Kairos is locked in for every account on this computer, but anyone with the administrator password can undo it. The person Kairos is for should use a standard account, and someone else should keep that password.',
    admin: 'Administrator',
    standard: 'Standard',
    you: 'you',
    adminWarning: name => `${name} is an administrator and can undo the lock. If Kairos is for ${name}, change this to a standard account.`,
    none: 'Kairos Locker couldn’t list this computer’s accounts.',
    howTo: {
      windows: 'To change an account, open Settings → Accounts → Other users (or Family), choose the account, then Change account type.',
      linux: 'To change an account, open Settings → System → Users (or Settings → Users) and turn off Administrator.',
    },
  },

  browsers: {
    title: 'Browsers',
    body: 'Choose the browsers to lock Kairos into. You can include ones that aren’t installed yet.',
    found: 'Found on this computer',
    notFound: 'Not found from this account',
    notFoundHint: 'Choose it if someone else here uses it or might install it.',
    notCovered: 'Not covered',
    notCoveredBody: 'Kairos Locker can’t lock Kairos into these. Remove them, or block them with parental controls.',
    pickOne: 'Choose at least one browser.',
  },

  protections: {
    title: 'Protections',
    body: 'Each of these closes a way around Kairos. The ones we recommend are already on.',
    devtoolsQuestion: 'Turn off developer tools?',
    devtoolsYes: 'Yes, turn them off',
    devtoolsNo: 'No, keep them',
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
    managed: 'Your browsers will then say they’re managed by your organization. That’s normal: it means the policies are on.',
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
    restart: 'Restart your browsers to finish. Kairos installs itself soon after they open.',
    open: names => `Open now: ${names}. Save anything you’re working on first.`,
    closeNow: 'Close them now',
    closing: 'Closing…',
    stillOpen: names => `Still open: ${names}. A page may be asking about unsaved work. Close it yourself, or try again.`,
    reopen: 'Open your browsers again to finish. Kairos installs itself soon after they open. Anyone else signed in to this computer should restart theirs too.',
    check: 'To check, open a browser’s extensions page. Kairos should be there, with no way to remove it.',
    next: 'Next steps',
    stepCopyKept: 'Open Kairos in each browser and check that your settings are there. If you change them later, export them again and add the new file here, under Change protections.',
    steps: [
      'Open Kairos’s settings in one browser and unlock them with the password you chose; there’s no need to create another. Set Kairos up the way you want, export it (General → Backup), and add the file here under Change protections. Every locked browser then uses the same settings.',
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
    title: 'Undo the lock-in',
    body: 'This removes everything Kairos Locker set and puts back what was there before. You’ll need the administrator password.',
    firefox: 'Firefox keeps Kairos, with its password and settings, but it can be removed like any other extension.',
    chromium: names => `${names} will remove Kairos and its settings. To keep the settings, export them first (Kairos’s settings → General → Backup). Afterwards, install Kairos from the store and import them.`,
    restart: 'Restart your browsers afterwards.',
    restartNow: 'Restart your browsers now.',
    confirm: 'Undo',
    doneTitle: 'Kairos is no longer locked in',
    partTitle: 'Kairos Locker’s changes are undone',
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
    note: 'You only set this once. It’s Kairos’s password in every browser you lock, for everyone who uses this computer, and it replaces any they already have. Don’t reuse the administrator password.',
    keep: 'A password is already set. Leave these empty to keep it, or type a new one to change it in every locked browser.',
    first: 'Password',
    again: 'Password again',
    short: n => `Use at least ${n} characters for Kairos’s password.`,
    easy: 'That password is too easy to guess. Use a few words, not only numbers or a common password.',
    mismatch: 'The two passwords don’t match.',
    review: 'The new password, in every browser above',
    reviewKept: 'The password already set, unchanged',
  },

  settings: {
    title: 'Kairos’s settings',
    note: 'Optional. Each browser and account has its own Kairos settings. Add a settings file here to give them all the same ones, and to bring them back if someone erases Kairos’s data. The password works without this.',
    how: 'To make the file, set Kairos up in one browser, then choose General → Backup → Export in its settings. You can add it later under Change protections, and choose a new one whenever you change Kairos. Anyone using this computer can read the file, including your blocked sites and words, but not the password.',
    none: 'No settings file chosen.',
    choose: 'Choose the settings file…',
    replace: 'Choose another file…',
    chosen: name => `Ready: ${name}`,
    ready: 'The new copy is ready.',
    kept: 'A copy is kept.',
    stop: 'Don’t keep a copy',
    stopped: 'The copy will be removed. Kairos’s settings in each browser stay as they are.',
    lock: 'Never allow less than this copy',
    lockNote: 'Kairos’s password can then only make Kairos stricter. Loosening anything takes the administrator password and a new file here.',
    review: 'The new copy replaces the settings in every browser above',
    reviewKept: 'A copy is kept in case Kairos’s data is erased',
    reviewLocked: 'Nothing looser than the copy is allowed',
    statusNone: 'Each browser and account has its own settings, and erasing Kairos’s data resets them. To keep a copy, choose Change protections.',
    notKept: 'Not kept',
    on: 'Kept',
  },

  guard: {
    title: 'The guard',
    label: 'Close a browser that runs without Kairos',
    note: 'A browser can be started in ways that turn its extensions off. If a locked browser runs without Kairos, the guard shows a message, then closes the browser 30 seconds later unless Kairos starts.',
    light: 'It’s a small background service that sleeps until a browser starts. It keeps no record of what anyone does and never uses the internet.',
    review: 'Closes a locked browser that runs without Kairos',
    firstRun: 'Extra time for a new browser',
    firstRunTime: m => (m ? `${m} minutes` : 'None'),
    firstRunNote: 'Kairos can’t start in a new browser until its welcome pages are finished. With less time, the browser may close on someone still setting it up.',
    firstRunReview: m => (m ? `Gives a new browser ${m} minutes for its welcome pages` : 'Gives a new browser no extra time for its welcome pages'),
    stopped: 'Not running',
  },

  dns: {
    title: 'Family-safe DNS',
    label: 'Use a family-safe DNS service',
    note: 'A second layer of protection: a DNS service that blocks adult websites in every browser and app on this computer.',
    noteBrowsers: 'A second layer of protection: a DNS service that blocks adult websites in the browsers you lock.',
    choose: 'Which service?',
    privacy: 'Privacy policy',
    tradeoffs: [
      'The service you choose sees the name of every website this computer looks up, as your internet provider does now.',
      'Sign-in pages for hotel or airport Wi-Fi may not open, and a work VPN may stop finding its sites. To pause it, open Kairos Locker, choose Change protections and turn this off.',
      'An app that brings its own DNS or VPN can still get around it.',
    ],
    browsersOnly: 'Kairos Locker can’t change how this computer looks up websites, so other browsers and apps won’t be covered.',
    reviewComputer: name => `${name}, for the whole computer`,
    reviewBrowsers: name => `${name}, in the locked browsers only`,
    on: 'On',
  },

  update: {
    title: 'Updates',
    label: 'Check for Kairos Locker updates',
    note: 'Each time Kairos Locker opens, it checks a small public file on GitHub for the latest version. It sends nothing about you and installs nothing. Kairos itself updates through your browsers either way.',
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
