# Art Engine

A SillyTavern extension that puts your characters into a scene: transparent character art composited over a shared library of backgrounds, sized and lit to match. You can pop the scene out onto a second monitor.

## The window

Open it from the extensions (wand) menu → **Art Engine**. It floats over SillyTavern: drag it by its header, resize it from the corner, lock it, or minimize it to a small round button. It has three views:

- **Stage:** the composited scene. Pick the background at the bottom, and add or remove characters.
  - Click a character to adjust them: outfit, image, size, lighting, flip. Drag a character to move them.
  - The ruler button shows the background's **horizon** (eye level), which you can drag into place.
  - The wand button (**Auto**) undoes every hand adjustment.
- **Characters:** each character's images, sorted into **outfits** (Workout, Swimsuit, Casual, Armor…).
  - Drop images onto an outfit tab to add them. Click one to view it, and **Show on stage** to use it.
  - **Edit** lets you move images between outfits (or drag them onto a tab) and remove them.
- **Backgrounds:** a library shared by every character. Name each one after its location (Beach, Gym, Great Hall). Click one to put it on the stage.

## How the stage works

- **Characters:** each has a name, a **height** (5'6" or 168 cm) and an optional link to a character card. A linked character goes on stage by themselves when their chat opens. In a group chat, every linked member goes on stage together.
- **Calibration:** when you add a transparent image, you mark the top of the head, the eyes and the feet (or "feet aren't in this image"), and which way the character faces. Art Engine uses that to size characters by real height with an eye-level camera. Cropped images stand closer to the camera so the cut edge stays out of frame.
- **Layout:** a lone character stands off-center, away from the light. Groups spread out and scale down as more join. Characters turn to face each other.
- **Auto-match:** light and color are matched to the part of the background behind each character. Haze lifts their shadows to the scene's, a rim light comes from the brightest part of the background, and grain, edge softening and a ground shadow are added. The background is blurred (4px by default) so characters stay the focus.
- **Full scenes:** images that aren't transparent still work. They're shown on their own, without a background.

## Second monitor

Click the pop-out button in the window's header. The stage opens in its own browser window: drag it to your other monitor and press **F** (or double-click) for fullscreen. It follows the main SillyTavern tab live. It only displays, so it can't overwrite your settings. Keep the SillyTavern tab open. If you reload it, the pop-out reconnects by itself.

## Storage

- Character images go to `user/images/<character>`, the same folder SillyTavern's gallery uses.
- Backgrounds go to `user/images/ArtEngine_Backgrounds`.
- Only metadata (outfits, calibration, heights) is kept in the extension settings.

## Install

In SillyTavern, open **Extensions → Install extension** and paste:

```
https://github.com/leonlienid-afk/ST-ArtEngine
```

## Planned

The AI picks the outfit and the background location from what's available, with stickiness, so the scene only changes when the story clearly moves.
