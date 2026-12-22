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
- **Life and depth:** characters breathe and shift their weight, each on their own rhythm. The camera drifts slowly, moving the background less than the characters for a parallax sense of depth, and it settles in when the location changes. Newcomers walk in from the nearer side, and outfit changes dissolve. Set **Motion** to Off, Subtle or Lively under Extensions → Art Engine. Your system's reduce-motion setting is respected.
- **Talking and leaning in:** while a reply streams in, its character moves gently as if speaking, and the camera leans a little toward whoever is talking. Characters who leave the stage walk out toward the nearer edge.
- **Camera direction:** a new place or a new arrival gets a wide shot. Once one or two characters are in conversation, the camera moves in, and it pulls back when others join. It stays wide while a character is selected for adjusting. Turn it off with **Camera moves in for conversations**; it also needs Motion on.
- **Light:** a soft glow comes from the brightest spot in the background, ground shadows fall away from that light, and a character dragged further back turns slightly hazier and softer. A film finish (vignette and fine grain) ties the picture together. The glow and the finish strength are in settings.
- **Director cam in the pop-out:** now and then the camera glides in, pans slowly up or down a character, or pushes in or pulls out from the face. With several characters it also pans across the group, and otherwise favors whoever is speaking. About half the time you see the full stage. Using the mouse in the window brings the full stage back at once, and the camera waits until the mouse has been still for 10 seconds. A new background, arrival or outfit is always shown in full first. While it's on, it replaces the conversation close-up in the pop-out. Turn it off with **Director cam**; it also needs Motion on.
- **Close-ups in the pop-out:** scroll to zoom in toward the mouse, up to 4×, and move the mouse to look around. Leaving the window, Esc or 0 springs back to the full shot.
- **Speaker focus:** whoever spoke last steps forward a touch and the others dim a little. In group chats, the focus moves as soon as the next member is picked to reply. It can be turned off in settings.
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

## Visual novel mode

The popped-out stage shows each reply in a text box, one beat at a time. Narration appears as captions. Spoken lines get a name plate, and that character is highlighted while you read (and framed, if the director cam is off). The wording is never changed, and no extra AI requests are made.

- **Go on:** click, Space or the right arrow. The first press finishes a line that's still typing.
- **Go back:** the left arrow, within the current reply.
- **Auto (A)** goes on by itself. **Hide text (H)** clears the view of the art.
- Double-click doesn't toggle fullscreen in this mode; use F, F11 or the button.
- Turn it on or off, or show only the spoken lines, under **Extensions → Art Engine**.

Who's speaking is worked out from the text, so a line with no name nearby can sometimes get the wrong name.

## The AI picks the scene

No prompt editing needed: Art Engine adds its own short instruction listing the backgrounds and the outfits of the characters on stage. It only does this when there's something to choose: at least two backgrounds, or a character with at least two outfits that have images. Turn it off, or switch how it works, under **Extensions → Art Engine**. **Show what the AI is told** shows the exact instruction.

- **Tag at the end of each reply (default):** the AI ends its reply with a line like `[scene: Beach | Fleur: Swimsuit]`. Art Engine reads it and removes it from the message, so it isn't shown or sent back to the AI. It costs no extra requests. While a reply streams, the line may show briefly.
- **Separate AI call after each reply:** one extra short request after each reply asks only for the scene. Your replies stay untouched, at the cost of a request and a moment's delay.

The scene is sticky:
- Names that don't match anything are ignored. Close misspellings and first names are matched.
- Repeating the same outfit keeps the image already shown. When the place changes or a character arrives, their image rotates to another one of the same outfit, the one shown longest ago, so all your art gets used. A pinned outfit keeps its image.
- Every chat keeps its own background, cast, outfits, placement and pins. A chat you open for the first time starts with default outfits, and the AI picks what fits.
- Each pick is saved with its message and swipe, so swiping, deleting messages or reopening a chat brings back the matching scene.

### Narrator cards and open casts

Some cards play many characters, like a narrator or a world card. When a chat's card has no Art Engine character linked to it, the chat gets an **open cast**: any of your characters with cut-out art can appear, and the AI decides who's present. Your art for Fleur works in a Hogwarts narrator chat with no extra setup. The tag gains a cast part, like `[scene: Beach | cast: Fleur, Gabrielle | Fleur: Swimsuit]`.

- Characters walk on and off as the story brings them in, and stay until someone clearly arrives or leaves.
- In a group chat with a narrator, linked members always stay on stage and the narrator can bring others in.
- The highlight goes to whoever is speaking in the narrator's text: the character named alongside the last spoken line, not one named inside it. A line written as `Name: …` counts too.
- To keep the current cast, use the people pin on the stage. To turn open casts off, untick **Cards with no linked character** in settings.

To stop the AI changing something, pin it: use the pin button next to the background on the stage, or next to a character's outfit in their adjust panel.
