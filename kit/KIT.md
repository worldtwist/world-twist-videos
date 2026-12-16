# World Twist video kit

Everything needed to make one "In this world…" short (vertical 1080×1920, 30 fps, ~45–55 s)
for the World Twist channel. The first video (2026-11-08, "the kinder you are, the taller you
grow") was made with exactly these files; `src/scenes.tsx`, `src/events.json`, `src/Labels.tsx`
(CURVES) and `script.json` are that story's versions — use them as the model for new stories.

## 0. Before anything else (skip days, "alive" marker, duplicates)
- **Skipped days (owner's choice): 2026-11-16.** If today's date (Africa/Casablanca) is listed here, do NOT make
  or post a video; end the run after a one-line report.
- `git pull`. If `stories.md` already has any row for today's date, today's video already exists or is being made
  elsewhere (e.g. by the backup in the owner's chat): do NOT make or post another one; end after a one-line report.
- Otherwise, right away add the row `| YYYY-MM-DD | in progress (scheduled run, started HH:MM) | | |` to `stories.md`,
  commit and push. This tells the backup check (08:30 in the owner's chat) that the scheduled run is alive.
- Right before posting, `git pull` again: if today's row is no longer your own `in progress (scheduled run…)` row
  (e.g. it says `backup in chat` or the video is already posted), do NOT post.
- When done, replace today's in-progress row with the normal finished row.
- The backup in the owner's chat follows the same rules with the marker `in progress (backup in chat)`.

## 0b. Performance check — before writing EVERY story (owner's request, 2026-12-10)
Look at how the last videos did and let it decide today's story. Takes ~5 tool calls:
1. **Instagram reels (Metricool, brand 7969308)**: `getAnalyticsDataByMetrics` from 35 days ago to now with
   `IGRE02` (date+time), `IGRE23` views, `IGRE11` reach, `IGRE24` average watch time (s), `IGRE28` 3-second view rate,
   `IGRE30` skip rate (% who swipe away in the first 3 s), `IGRE10` likes, `IGRE21` shares, `IGRE12` saves, `IGRE07` comments.
   This is the only source with watch time and swipe-aways, so it is the main signal.
2. **YouTube (Buffer)**: `list_posts` org `6af9842cb8d434e1d6d03c30`, channel `6af98537ece6dfde5fd048bf`, status sent,
   `includeMetrics: true`, sorted by dueAt desc → views, likes, comments per Short. (Windsor's YouTube reads are blocked
   on its free plan while 3 accounts are connected; Metricool returns no YouTube analytics.)
3. **TikTok (Buffer)**: same for channel `6af984deece6dfde5fd0448e` — only useful once TikTok is reconnected in Buffer.
4. Add one row per video that is at least 2 days old and not yet in `performance.md` (repo root), then compare the
   newest videos with the channel average: which hooks / topics / moods / lengths beat the average on watch time and
   skip rate? Update the "Current lessons" list at the top of `performance.md` (max ~8 lines, keep what still holds).
5. Apply the lessons to today's story, and say in the final report which lesson you applied.
If a data source fails, note it in the report and carry on — never skip the video because of analytics.

## 1. Rebuild the workspace (fresh cloud session)
Scripts use absolute paths under `/root/work/itw`, so copy the kit there:
```
mkdir -p /root/work && cp -r kit /root/work/itw && cd /root/work/itw && npm ci
mkdir -p audio out/scenes
```
Then install the voice/transcription tools (the `video-editor-setup` skill describes it):
- Kokoro: `pip install --break-system-packages kokoro-onnx soundfile librosa`, models from
  `https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx`
  and `.../voices-v1.0.bin` into `/root/tools/kokoro/`.
- whisper.cpp built in `/root/tools/whisper.cpp` with `ggml-base.en.bin`
  (from `npm pack whisper-addon`, file `package/models/ggml-base.en.bin`, SHA1 137c40403d78fd54d454da0f9bd998f78703390c).
- Headless Chrome: `remotion.config.ts` points at
  `/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`.
  If that path is missing, use `ls /opt/pw-browsers/*/chrome-headless-shell-linux64/chrome-headless-shell`
  and update `remotion.config.ts`, `stills.mjs`, `stills2.mjs`.

## 2. Pipeline
1. **Story** → `script.json`: list of `{id, text}` lines, one per scene. Start with "In this world…".
   Voice: Kokoro `am_michael`, speed **1.3** (owner, 2026-12-10: "make the voice faster"; `python3 tts.py`,
   override with `SPEED=1.25 python3 tts.py` only if Whisper can't split the words).
   **Story style since 2026-12-10 (owner: "horror or scary or something catching")** — see "Story style" below.
2. **Word timings**: for each `audio/<id>.wav`, convert to 16 kHz mono and run
   `whisper-cli -m models/ggml-base.en.bin -f x.wav -ml 1 -sow -oj -of audio/<id>`.
   `build_timeline.py` needs the same word count in script and Whisper output for each line
   (fix the script text if Whisper splits/merges a word, or run `python3 fix_words.py`, which re-splits merged words by
   character length; check a line with a long pause by hand). Edit its `tail` (extra seconds after a
   line, for actions) and `KEY` (keywords shown in yellow) for the new story, then run it →
   `src/timeline.json` + `voice.wav`.
3. **Scenes** → `src/scenes.tsx`: one function per script id returning `{cam, focus, node, sky?}`.
   **Mood** (`src/look.json`): `{"sky": "night"|"dusk"|"day", "music": "spooky"|"upbeat"}` — default night + spooky.
   Night/dusk add a dark sky, moon, fog, glowing house windows, street lamps along the sidewalk (x≈3.7, every 13 units
   from z=8) and at the lunch area, and a dark vignette. A scene can override with `sky` in its Shot (e.g. a day
   flashback). Characters stay readable at night (lamps + moonlight); still check the stills.
   Spooky tools: expressions `scared`, `creepy` (too-wide grin), `sus` (side glance) on top of the old ones;
   `CAST.shade` = a dark figure with glowing eyes (expr `smile` = eyes only, `creepy` = glowing grin) for living
   shadows, strangers, "something behind you". Any Look can get `glowEyes` (e.g. a pale "taken" version of a kid).
   The fog example has `FogBank` (a rolling fog wall built from sprites), `Swallow` (fog closing in on one spot) and
   a `Door` that opens and glows; keep fog BEHIND the characters and away from the camera or it washes the frame out.
   `kit/examples/2026-12-11-snowman-blink/` has a blocky `Snowman` (glowing eyes, creepy grin, glasses option),
   snow on the ground + falling flakes (`snowy()` wrapper), `SnowPuff`, and uses two Shot fields that every scene can set:
   `dark` (0..1: every street lamp and window goes out and the light dims, for "the lights went out") and `black`
   (a black frame over the picture, e.g. a blink). Its camera notes: the frame is narrow (≈29° wide), so look slightly
   below the heads to keep faces above the captions; in scene 1 keep the monster's face below the hook title (~top 30%).
   `kit/examples/2026-12-12-moon-takes/` has a `Moon` with a face (canvas sprite: eyes open/closed, glowing pupils that
   look around, creepy grin with teeth), `moonFor(cam, x, y, r)` (puts the moon at a chosen screen pixel and size, so it
   never hides behind the hook title or captions), a `Beam` of moonlight (additive cylinders + ground spot + light + rising
   motes) that lifts kids up, and two Shot fields: `noMoon` (hide the world's little moon) and `hideTable` (remove the picnic
   table, open grass in front of the lunch stand; kids hide sitting against the stand's front at z≈40.25).
   `kit/examples/2026-12-13-clock-tower-takes/` has a `Tower` across the road (x≈-17.5, z≈-12.5; clock face with eyes, grin and
   hands drawn on a canvas, a little door with a ledge), a glowing clock `Dial` on the ground under a kid, chime `Pulses`, and an
   `aim(pos, target, py, px)` camera helper (puts a world point at a chosen screen pixel). Kids are ~3.5 units tall at scale 0.6:
   keep cameras 7–10 units away for a full body.
   `kit/examples/2026-12-14-scarecrow-finds/` has a blocky `Scarecrow` on a pole in a cornfield across the road (pole at x=-23, z=30,
   facing the road; burlap face on a canvas with glowing green eyes and a stitched grin that opens; head turn/tilt/nod; arms that
   cover its eyes and a `peek`; a `max` option that dresses it in Max's jacket and hair), a `Field` (corn merged into one geometry
   so it renders fast, hay bales, a lantern post at z=37.5 kept out of every camera line), glowing `Count` numbers (sprites; put them
   on the chest below the captions — beside the head they fall outside the narrow frame), a green `Found` ring under the kid it
   finds, a straw `Swirl` that takes a kid, and `aim(pos, target, py, px, fov)` with a fov. Hook framing that works: the monster's
   face under the title and two scared kids FACING the camera at the bottom (monster looming behind them).
   `kit/examples/2026-12-15-reflection-wants-out/` has the first INDOOR set: a bedroom built far from town (`room(cam, node)` puts local
   coordinates at x=300; floor, star wallpaper, rug, bed, `LampStand`), a standing `Mirror` that is a real opening into a glowing blue
   "mirror world" (characters can stand inside, step through, be pulled in; `ripples`, `frost`, `glow` params), a `WindowWall` with a big
   moon, `Refl` (exact mirror image of a character in front of z=0) and `Flip` (left-right flipped character, text reads backwards).
   `Look.print: 'LEO'` prints a name on the front of a top (letters L, E, O drawn; add more in Blocky.tsx; give the look a new `key`), and the Shot
   field `white` (0..1) is a flash over the picture. Keep glowing monsters in a clearly unreal colour (ghost blue), never dark brown skin
   with bright features.
   `kit/examples/2026-12-16-dark-is-hungry/` has a night PLAYGROUND set (local coordinates around x=300, own dark violet dome and floor,
   `set(cam, focus, node)`): `Lamp` (a pool of light with a crisp edge that can shrink, flicker and die; `h`, `cone`, `post` options),
   `Dark` (a giant cloud face placed by screen pixel with glowing magenta eyes, grin and a mouth that opens), blocky dark `Hand`s that
   creep to the edge of the light, `Star` (a star night light with a sleepy face and a protective `bubble`), `Smoke`, `Swings`, `Slide`,
   `Bench`, `Eyes`. Framing that works: monster face at y≈500–720 px, caption under it, full-body kids standing BELOW the caption
   (feet at y≈1800); keep the lamp head out of frame (`h` 14–15, `cone={false}`) when it would cover the face. `dark: 1.08` in the Shot.
   A counted line ("Eight... nine... ten.") comes out of Kokoro too fast and Whisper merges it into one token: voice each word separately with pauses.
   `python3 tts_parts.py` does this: write `script_parts.json` (`[{id, parts: [[text, pause_after_seconds], …]}]`) instead of `script.json`; it voices
   each piece, adds the pauses, times the words and writes `script.json` (example: `kit/examples/2026-12-16-dark-is-hungry/`).
   The lamp at z=-44 was removed (it blocked the path to the house at z=-45). `kit/examples/2026-12-10-stay-mad-wall/` has a brick `Wall`
   that grows row by row and crumbles (good template for any growing/vanishing prop).
   The hook line is shown automatically in big text at the top for the whole first scene (`HookTitle.tsx`,
   text = first line of script.json via `build_timeline.py` → `timeline.title`).
   Reuse the cast in `Blocky.tsx` (`CAST`: leo, max, gran, newkid, mia, sam, zoe, ben), the town in
   `World.tsx` (sidewalk along z at x≈0, road at x≈-7, houses at x=15.5/-23, lunch area at `LUNCH`),
   `Burst` from `fx.tsx` for grow/shrink sparkles. Helpers: `step`, `kf`, `kf3`, `walkPose`, `idle`, `laugh`.
   Keep trees/props out of the camera line; keep heads below y≈1050 px only if captions would cover faces.
4. **Numbers over heads** (`Labels.tsx`): CURVES maps character key → value by scale. For a story
   without a counter, set `CURVES = {}` (no numbers). For a story with a counter, map it there.
5. **Captions** (`Captions.tsx`): one word at a time, lower-middle, keywords yellow. Automatic.
6. **Sound** — mood from `src/look.json` `"music"`: `"spooky"` (default since 2026-12-10: A-minor music box,
   low drone, heartbeat kick, ticking clock; extra effect types `sting` (creepy reveal), `heartbeat`, `creak`,
   `swell` (rising tension that peaks at t — put it right before a reveal)) or `"upbeat"`
   (owner's choice 2026-11-12, still available: the sound of the trending "In this world…" shorts —
   upbeat, plucky synth-pop / chiptune at ~122 BPM with kick, clap, hi-hats and bass, a soft whoosh
   on every scene cut and a sound effect on every twist). `make_audio.py` builds it from
   `src/timeline.json` + `src/events.json` and needs NO edits per story — only write `src/events.json`:
   `{scene_id: [{"t": local_seconds, "type": ...}]}` with types `grow` (good thing / number up),
   `shrink` or `drop` (glitchy pitch-drop: bad thing / number plunges), `thud`, `push`, `pop`
   (something appears), `ding` (idea, "correct!"), `sparkle` (magic change), `whoosh` (fast move).
   Put an effect on every twist and reveal, like the trending shorts do. For a sad or emotional
   beat add `{"type": "calm"}` (whole scene) or `{"t": x, "type": "calm"}` (from x to the scene's end;
   optional `"until"`): drums stop and the music goes soft. Cut whooshes and the opening hit are
   automatic. `python3 make_audio.py` makes `music.wav` + `sfx.wav`; mix with:
   `ffmpeg -i voice.wav -i music.wav -i sfx.wav -filter_complex "[0:a]aresample=44100,aformat=channel_layouts=mono,asplit=2[v][vk];[1:a]volume=0.55[m];[m][vk]sidechaincompress=threshold=0.03:ratio=6:attack=15:release=350[md];[2:a]volume=0.8[s];[v][md][s]amix=inputs=3:normalize=0:duration=longest,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100[out]" -map "[out]" -c:a aac -b:a 192k -ac 2 mix.m4a`
7. **Check before rendering**: `node stills.mjs <frames…>` renders full-size stills to `out/st_*.png`;
   `python3 sheet.py out/sheet.jpg out/st_*.png` makes a contact sheet. Look at the key moment of
   every scene. Fix framing, blocked shots, clipping, unreadable captions.
8. **Render**: `./render_all.sh` (≈0.7 s per frame on 2 cores in Dec 2026 → ~12 min for 30 s; allow up to 40 min).
   `./render_some.sh id1 id2 …` renders only those scenes, so finished scenes can render while you fix others. One file per scene
   in `out/scenes/`; rerunning skips finished scenes. Join and add sound:
   `ls out/scenes/*.mp4 | grep -v tmp | sed "s/^/file '/; s/$/'/" > out/list.txt`
   `ffmpeg -f concat -safe 0 -i out/list.txt -c copy out/video_only.mp4`
   `ffmpeg -i out/video_only.mp4 -i mix.m4a -map 0:v -map 1:a -c:v copy -c:a copy -shortest -movflags +faststart out/final.mp4`
   Web copy (<20 MB, for GitHub/My videos): `ffmpeg -i out/final.mp4 -c:v libx264 -crf 24 -preset veryfast -pix_fmt yuv420p -c:a copy -movflags +faststart out/web.mp4`
9. **Final check**: 1 fps contact sheet of the whole video, frame count = timeline frames, audio
   present (`ebur128` integrated loudness around -14 to -16 LUFS).

## Story style (since 2026-12-10, from the performance check)
Why: every video got ~1,100–2,000 views and stopped. On Instagram 31–43% swiped away in the first 3 s and the average
viewer left at ~20 s of 53 s (TikTok 10–15 s), so most people never saw the twist. Rules:
- **25–35 seconds, 8–10 short lines** (at speed 1.3). Every line moves the story; no slow establishing shots.
- **Second 0 shows the strange thing happening** (mid-action, already weird) while the hook line is said; the hook
  is also on screen in big text. The first line is the rule: "In this world… <rule>." in ≤ 3 seconds.
- **Spooky mystery tone**: night or dusk, an eerie rule, rising tension, a creepy reveal.
- **The ending, EVERY video (owner's rule, 2026-12-10): the hero sacrifices himself.** The monster / curse comes to
  take someone, and the hero gives himself up to save the others — his friends, everyone, or even the bully who was
  mean to him (the strongest version). He is *taken* (swallowed by the fog, pulled into the shadows, frozen,
  vanishes…), never hurt on screen. The last shot is creepy-sad and makes people comment or rewatch: something of
  him left behind, his glowing eyes in the dark, a door left open for him. Example: `kit/examples/2026-12-10-fog-takes/`
  (every night at nine the fog takes anyone outside; the new kid saves Max, his bully, and the fog takes him instead).
- **Change everything else every time**: a new rule, a new monster (never reuse one from stories.md: the shadow that
  steps closer, the nine o'clock fog, the snowman that moves when nobody looks, the full moon that takes one kid, the midnight clock tower, the scarecrow that plays hide and seek, the mirror reflection that swaps places and the hungry dark with the dying lamps are used). Change the plot mechanism too, not only the monster (the clock tower copied the moon's "takes one kid / floats up / waves back" and flopped), a new setting, a different hero and a different person saved.
- **Child-safe line (YouTube removes scary videos that use kid-style cartoon characters if they cross it):** no
  blood, injury, weapons, violence or on-screen death; being taken is a magical vanish, never pain. Scares come from
  mystery, shadows, fog, glowing eyes, things moving on their own, things that get closer, rules with consequences.
  No real brands, people or copyrighted characters; never use the word Roblox.
- Don't reuse the "Max is mean → shrinks → learns a lesson" plot (used ~10 times, weakest retention). Vary the hero
  and the kind of twist.
- Captions, titles and the first frame must make sense with the sound off.

## 3. Publishing (Buffer since 2026-11-15; Metricool Free stopped at 20 posts/month)
- Commit the web copy to this repo as `videos/YYYY-MM-DD-<slug>.mp4` and push to `main`.
  Public URL: `https://raw.githubusercontent.com/worldtwist/world-twist-videos/main/videos/<file>`.
  Buffer fetches the video from that URL (tested 2026-11-15, all 3 networks published).
- Post with the **Buffer** connector (NOT Metricool). Organization "My organization" id `6af9842cb8d434e1d6d03c30`,
  timezone Africa/Casablanca. One `create_post` per channel, `schedulingType` "automatic",
  `assets` = [{video: {url: <public URL>}}].
  **Post time: 9:30 AM owner's time every day** (owner's choice, 2026-11-15): take `currentTime` from `get_account`;
  if it is before 09:25, use `mode` "customScheduled" + `dueAt` = today 09:30:00 with the same UTC offset;
  if the video is late (09:25 or later), use `mode` "shareNow".
  - YouTube channel `6af98537ece6dfde5fd048bf` ("World twist"): `text` = description;
    `metadata.youtube` {title, categoryId "1" (Film & Animation), privacy "public", madeForKids false, isAiGenerated false, type "short"}
    (Buffer requires `type` "short" | "regularVideo" since 2026-11-24).
    No thumbnailOffset on YouTube.
  - TikTok channel `6af984deece6dfde5fd0448e` (world.twist6): `text` = caption; `metadata.tiktok` {title, isAiGenerated false};
    optional video `metadata.thumbnailOffset` (ms) for the cover.
  - Instagram channel `6af98489ece6dfde5fd0408f` (wor_ldtwist, business): `text` = caption;
    `metadata.instagram` {type "reel", shouldShareToFeed true, isAiGenerated false}; optional `thumbnailOffset`.
  - Never guess channel ids: if a call says a channel is unknown, run `list_channels` for the organization.
  - Buffer's docs now say to upload media first with `upload_asset`, but that tool answers "requires additional permissions" on this connection
    (2026-12-15). `create_post` with `assets: [{video: {url}}]` still works; check the returned `source` and `durationMs`.
  - A few minutes later, `get_post` on each post id: `status` "sent" and `externalLink` = the public link.
    YouTube/TikTok take ~1-2 min, Instagram ~3 min. Status "error" has an `error` field: report it.
  - Buffer Free: 3 channels, max 10 *queued* posts per channel (shareNow posts don't wait in the queue), no monthly cap.
    YouTube unverified channels: max 10 posts per 24 h.
    In practice the World twist YouTube channel refused a 4th Short inside a rolling 24 h (2026-12-11: three videos on
    2026-12-10 at 09:30, 12:20, 13:10 → the 09:30 post failed "daily posting limit reached"; shareNow at 09:35 worked).
    After a day with extra videos, retry a failed YouTube post with shareNow once the oldest one is 24 h old.
- Metricool (blogId 7969308) is no longer used for posting: its Free plan allows only 20 posts per calendar month.
- Owner's choices: no AI label on TikTok/Instagram, YouTube "made for kids" = NO (changed 2026-11-09 so comments stay on), same voice every time
  (am_michael; speed 1.3 since 2026-12-10), spooky mood by default since 2026-12-10 (upbeat synth-pop still available).
- Characters: original blocky cast refreshed 2026-12-10 (glossy plastic, bigger heads and faces, new expressions).
  The owner asked for them to look "exactly like Roblox"; that was declined (another company's design, copyright-claim
  risk). Keep them original: never copy a real game's avatars, faces, logos or name.
- **"My videos" artifact page: STOPPED (owner's choice, 2026-12-02).** Do NOT read, update or publish the
  "My videos" page (slug 49b9c475-…) or any other artifact, even if the scheduled task's prompt still lists that step.

## 4. Story log
See `stories.md`. Never repeat a rule that is already listed there.
