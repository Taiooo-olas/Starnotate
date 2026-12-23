# StarNotate for YouTube

Drop blue stars on the YouTube timeline. Hover a star to either:

- **🎙 Transcribe**: plays from the star and captures what the video says (from its captions) until you press **Stop**. That stretch of the timeline turns blue, and the transcript is saved on the star.
- **📝 Note**: write your own note instead, with no transcription. Stars with a note get a small white dot.

## Install (Chrome, Edge, Brave)

1. Unzip this folder somewhere permanent.
2. Go to `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and select the `starnotate` folder.
4. Pin the extension from the puzzle-piece menu. Clicking its icon opens your library.

## Use

- On any video, click the blue ★ in the player controls, or press **Alt+S** (Option+S on Mac), to star the current moment.
- Hover the star above the timeline for options. Clicking it jumps to that moment.
- **Ranges:** if you already know the part you want, press and drag a star sideways. A white circle follows your mouse, showing the times as you go. Let go and that stretch turns your star's colour. Drag the white circle to move the end, or drag the star to move the start. **Transcribe range** is instant: it pulls the words for that stretch straight from the video's captions, so you don't have to replay it, even for parts you've already watched. Drag a transcribed range's ends and the text updates to match.
- **Colours:** hover a star and pick a colour from the row of dots at the top of its popup (the rainbow dot opens a full colour picker). The star and its timeline section both change. Set the colour for new stars at the bottom of the library's sidebar.
- While transcribing, a pill at the top of the player shows the live text. Press **Stop** there, on the ★ button, or with **Alt+S**.
- **Your library** drops down from the extension icon (or open it with **📒 Hub** in a star's popup). It's laid out like the Notes app, and opens on the video you're watching if it has stars. Your starred videos are listed on the left, grouped by date, with search. The selected video's transcripts are on the right. Switch between **Transcripts** and **Notes** at the top. You can type notes right there and they save automatically. **Export** saves just that video as transcripts (.txt), notes (.txt) or both (.md). Click **★ N stars ▾** under a video to see all its timestamps; click one to jump there (it seeks the video if you're already watching it, otherwise opens it). Set the colour for new stars at the bottom of the sidebar.

## Sharing

- In the library, pick a video and press **🔗 Share**. A link is made and copied for you. Untick **Include my notes** if your notes are private.
- Send the link however you like (WhatsApp, iMessage, email). Everything is packed inside the link itself, so there's no account or server, and nothing is uploaded anywhere.
- When someone with StarNotate opens it, a banner appears on the video, with your stars shown faintly on the timeline. They press **Add to my stars** to keep them. Stars they already have aren't duplicated. Transcripts rebuild on their side from the video's captions.
- Without the extension, the link just opens the video.

## Notes

- A single star (no range) transcribes as the video plays, until you press Stop. Ranges are instant. If the captions can't be loaded directly, a range falls back to playing through.
- Transcription reads the video's captions (including auto-generated ones). If captions were off, they're switched on invisibly while it runs (the bar at the top shows the words) and turned back off afterwards. If you had them on, they stay as they were. If a video has no captions, the section is still marked blue, just without text.
- **No captions?** StarNotate listens to the video's audio instead, using Chrome's built-in speech recognition, and the words appear in the bar at the top as they're heard. The video has to play through the part, so it isn't instant. When your Chrome can recognise the language on your device it does it there. Otherwise Chrome sends the audio to Google's speech service. Pick the language under **Listening language** in the library. These transcripts are labelled "heard from audio".
- **Voice filter** (on by default, switch it off in the library): before the audio goes to the recogniser, it cuts rumble, hum and hiss, quietens the gaps between words, and evens out the volume so quiet speakers are easier to pick up. It only changes what the recogniser hears, not what you hear. It won't remove music or crowd noise.
- Everything is stored locally in your browser. Nothing is sent anywhere.
- Works on normal watch pages. Shorts are not supported because they have no timeline.

## Everything is free

There are no paid features and no payments. As well as everything on the video, you get:

- **Sync** between computers, using Chrome's own sync (same Google account in Chrome). Turn it on in **Settings**. Stars, ranges, colours, notes, collections and tags sync. Transcripts rebuild from captions on the other computer. Chrome gives each extension about 100 KB of sync space, enough for a few hundred videos. A video too big to sync is skipped and listed in Settings.
- **Collections and tags**: use **Organise** on a video. Filter the library with the menu under the search box.
- **Share pages anyone can open**: in **Share**, then **Share page**. Pick a collection in the filter and press **Share** to send a whole collection. **Import link** adds anything shared with you.
- **Send to apps** (Export menu): Notion, Readwise (each with your own key, added in Settings), Obsidian (opens a new note in the app) and Google Docs (copies formatted text and opens a new doc).
- **Backup and restore** in Settings.

### Before you publish

1. **Share pages.** Host `viewer.html` anywhere that serves plain files, for example free on GitHub Pages. Put its address in `config.js` as `viewerUrl`. Until you do, share pages download as a single HTML file you can send instead of a link. In `config.js` you can also set `homepageUrl`, so share pages show a "Get StarNotate" button.
2. **Permissions.** Notion and Readwise access is only asked for when someone connects them in Settings.

## Email sign-up (collecting emails)

The first time someone shares or exports, StarNotate asks for their email address.
After they sign up it never asks again, on that computer or any other computer
signed in to the same Chrome profile. A tick box (off by default) asks whether they
want tips and news, so you know who agreed to marketing emails.

To receive the emails, connect a Google Form (free; answers go into a Google Sheet):

1. Make a Google Form with two short-answer questions: "Email" and "Updates".
2. Click the three dots > Get pre-filled link, type anything in both, click Get link.
3. In that link, find the two `entry.NNNNNN` names. The first is Email, the second Updates.
4. In `config.js`, set:
   signup: {
     url: 'https://docs.google.com/forms/d/e/<FORM ID>/formResponse',
     fields: { email: 'entry.<first number>', updates: 'entry.<second number>' },
   }
   (The form ID is the long code in the form's link, between /e/ and /viewform.)
5. In the Form's Responses tab, click "Link to Sheets".

If `url` is empty, emails are only kept on the person's own computer.
Only email people who answered "yes" to Updates.

Store listing: in the Privacy practices tab, tick "Personally identifiable information"
(email address), and say it is used to contact users who opt in. Your privacy policy
must say the same.
