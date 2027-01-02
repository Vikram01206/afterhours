# Product

## Platform

web

## Users
Friends, couples and small private groups listening together from different places, on phones and computers. Many of them listen in Tamil and English.

## Product Purpose
Open a room, share a six-digit code, and hear the same song at the same second. Around the music: a shared queue, votes, chat, drawing, and lyrics that sweep word by word.

## Look
One screen-printed poster, everywhere: four flat inks (sage, cream, black, red) with hard edges, on a cream sheet whose margin always shows. The inks live in `web/src/lib/ink.ts` and `web/src/styles/tokens.css`.
- **The ground** is sage until a song is on. Then the cover picks the nearest of seven muted inks (`web/src/lib/light.ts`), so no cover can make a room look cheap. Black type reads on all of them.
- **The sheet** (`.paper`) carries anything you read or fill in: queue, chat, settings.
- **Red** is for the one thing to press, the needle head and the record label. Small red words use the darker `--mark`, because the flat red is too faint to read.
- The home page prints each section in one ink: sage, red, cream, black.
- **At night** the same poster is on dark paper: cream becomes the ink, the grounds keep their colour but go deep, the red wall turns oxblood and the deck turns to stained wood. It follows the device until someone picks. `--black` and `--cream` never change; use `--ink` for words and `--rule` for outlines so both work.

Young Serif for titles and song names, Libre Franklin for controls, Libre Caslon italic for quiet asides, Noto Serif bold for Tamil and the other Indian scripts. Shadows are solid black and fall down and to the left. No gradients, blur, glow or glass.

## Motion
- Home opens on a turntable, close up (`web/src/three/print.ts`). One record becomes three out of time, then they fall into step, and the camera drops through the red label into the next section.
- Records spin. Nothing leans or moves with the mouse.
- Walking into a room: the needle drops on the song that is playing, and the sound comes up as it lands. Not on a refresh. A tap skips it.
- All of it stands still for people who ask their device for less motion.

## Rules
- Tapping a song adds it to the queue. Playing it now interrupts everyone, so that is a separate button.
- Every suggestion can say why it is there.
- Suggestions go by the song, not just the artist, and stay in its language and near its years. Tamil follows Tamil, and the eighties follow the eighties.
- A change of song is a fade and a start, never a gap or a jump. The next song loads quietly while this one plays, and the room starts it when everyone can. Blending two songs together is only for when a song ends by itself.
- Anyone who arrives mid-song hears nothing until they are in step.
- No accounts. A name and six digits is all it takes, and a room keeps for a month after the last visit.
- A song its owner only allows on YouTube is swapped for another copy of the same recording, for everyone, without asking anyone. Usually that is the artist's own upload. With no copy it is skipped, and the room is told why.
- Words that do not fit are fixed by the people listening: tap the line being sung, and it is right for the whole room and the next one.
- The tour is five short steps, six on a phone, shown once, and Skip is always there.
- With the screen off, our own audio plays on with lock-screen buttons, and pausing there is only for you. YouTube stops its player, so YouTube songs keep the screen awake, and a phone that has been put down for a minute goes black by itself and plays on. Lyrics, chat and drawing stay lit. Pocket does it at once, and holding the screen brings the room back.
- An open tab moves to a new version by itself, but never during a song, with friends in the room or with something half written. Then it offers a button.
- One person, one place in a room. Leaving and coming back, on any visit, takes the same place again, and the browser's Back button leaves the room properly.
- Whoever started a room gets it back when they return. Someone standing in as host looks after the music, but cannot change who gets in or delete the room.
- The last song's words are never shown over the next song.
- A host who refreshes is still the host. The role moves on after 20 seconds away.
- The emoji button in chat is for computers. Phones have emoji on the keyboard.
- Lyrics are for the right song or not shown. Tamil songs use Tamil script first, with English letters under it.
- Quality labels say what a file really is.
