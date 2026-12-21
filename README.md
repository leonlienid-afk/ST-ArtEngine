# Art Engine

A SillyTavern extension that keeps each character's images organized and on screen while you chat.

- **Floating, resizable panels.** Drag one by its header, resize it from the corner, lock it in place, or minimize it to a small round button. Each character's panel remembers where you left it.
- **Characters.** Add a character with a name and, optionally, link it to a character card. A linked character's gallery opens by itself when their chat opens. In a group chat, one panel opens per linked member.
- **Categories and tags.** Every image can have a **location**, an **outfit** and a **mood**. Category tabs (e.g. College, Mall, Park, Gym) show the images that have the category's tags. Filter chips under the tabs narrow the view further (e.g. Gym → Tired).
- **Drag and drop.** Drop images onto a panel and they're added to the current tab, with its tags. You can also pick files, or pull in images already in the character's gallery folder.
- **Gallery and viewer.** A tab with several images opens as a grid. Click one to view it large, page through with the arrows or ←/→, and click the image for a full-screen view.
- **Edit mode.** Select images to move them to another category, change their tags, or remove them, with the option to also delete the files. You can also drag selected thumbnails onto a tab to move them.
- **Coverage.** A grid of one tag against another (e.g. Location × Outfit, filtered by mood) shows which combinations have images. Click a cell to open its images, or an empty one to drop images straight into it. Nothing has to be filled.

Images are uploaded to `user/images/<character>`, the same folder SillyTavern's built-in gallery uses, so they show up there too. Art Engine stores only tags and categories, in the extension settings.

## Install

In SillyTavern, open **Extensions → Install extension** and paste:

```
https://github.com/leonlienid-afk/ST-ArtEngine
```

Open it from the extensions (wand) menu → **Art Engine**. Its settings are under **Extensions → Art Engine**.

## Planned

- The AI picks the best-matching image for the scene from the available tags, with stickiness so the image only changes when the scene clearly does.
- Layered scenes: transparent character art composited over shared backgrounds, with calibration, horizon and auto-matching.
- Wishlist notes in the coverage grid and per-character heights.
