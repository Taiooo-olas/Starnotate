# StarNotate landing page

A plain HTML, CSS and JavaScript website. There's no build step and nothing to install.

```
index.html   the page
styles.css   colours, fonts and the demo animation
script.js    the optional click sounds for the demo
favicon.png  the browser-tab icon
goodbye.html the page shown after someone removes StarNotate
privacy.html the privacy policy
images/      pictures used on the page
v/index.html the share page: StarNotate share links (starnotate.com/v/#…) open here
```

## Open it in VS Code

1. Unzip the folder, then in VS Code choose **File → Open Folder…** and pick `starnotate-landing`.
2. To preview it, install the **Live Server** extension (by Ritwick Dey). Then right-click `index.html` and choose **Open with Live Server**. The page reloads every time you save.
   You can also just double-click `index.html` to open it in your browser.

## Things to fill in before it goes live

Search the project for these (Ctrl+Shift+F / Cmd+Shift+F):

- **When the Chrome Web Store approves StarNotate:** in `index.html`, change the three "Coming soon" buttons back to "Add to Chrome", and point the bottom one at your store link instead of the email link.

## Easy changes

- **Accent colour:** change `--accent` at the top of `styles.css`.
- **Text:** all the words are in `index.html`. Search for the sentence you want and type over it.
- **Renaming the extension:** search for `StarNotate` across the project and replace it.
- **Click timing in the demo:** the `CLICKS` list at the top of `script.js`, in seconds.

## Putting it online (free)

- **Netlify:** go to app.netlify.com/drop and drag the folder onto the page.
- **GitHub Pages:** put the files in a GitHub repository, then go to **Settings → Pages** and publish from the main branch.
- **Vercel or Cloudflare Pages:** also work. It's a static site, so there are no settings to change.

You can host the extension's `viewer.html` (for share pages) on the same site. Put that address in the extension's `config.js` as `viewerUrl`.

## The goodbye page (uninstall survey)

When someone removes StarNotate, their browser opens `goodbye.html`. Until it's connected,
the Send button opens an email to starnotate@gmail.com. To collect answers in a spreadsheet:

1. Make a new Google Form ("StarNotate uninstall feedback") with four short-answer questions:
   Reason, Details, Version, Browser. Settings → Responses: don't collect emails. Publish it
   for "Anyone with the link".
2. ⋮ → Get pre-filled link, type `test` in all four, Get link, copy it.
3. In `goodbye.html`, near the bottom, fill in `FEEDBACK`: the url ends in `/formResponse`
   instead of `/viewform`, and the four `entry.` numbers go in order.

## Ko-fi

In `script.js`, set `KOFI_URL` at the top to your Ko-fi page. Leave it empty to hide the links.
