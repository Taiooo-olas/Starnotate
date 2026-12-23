// StarNotate — settings to fill in before you publish.
globalThis.STAR_MARKS_CONFIG = {
  // Where you host viewer.html so anyone can open share pages, for example
  // 'https://yourname.github.io/starnotate/viewer.html'. Leave empty and share pages
  // are downloaded as a single HTML file instead of shared as a link.
  viewerUrl: '',

  // Your landing page or Chrome Web Store listing, shown on share pages as "Get StarNotate".
  homepageUrl: 'https://starnotate.com',

  // Where sign-up emails are sent. People are asked for their email once, the first
  // time they share or export. Any form service that accepts a normal form POST works.
  // Easiest free option is a Google Form (answers land in a Google Sheet):
  //   url:    'https://docs.google.com/forms/d/e/<FORM ID>/formResponse'
  //   fields: { email: 'entry.111111', updates: 'entry.222222' }
  // Leave url empty and emails are only kept on the person's own computer.
  signup: {
    url: 'https://docs.google.com/forms/d/e/1FAIpQLScH7n-CEWPGjK_-UsFHlm8k_82C7aiCGDcY748lEfb618xw_Q/formResponse',
    fields: { email: 'entry.1257055042', updates: 'entry.264719202' },
  },
};
