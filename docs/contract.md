# Contract: first version

Status: **approved by the maintainer on 2026-12-12**, except signing by Mozilla
(to be confirmed before any submission). First considered as "work package 5" of MaSuite,
then moved into this project at the maintainer's request.

Reference versions: LaSuite Meet `v1.39.0`, LiveKit server `v1.13.11`, `livekit-client`
`2.26.3`, Murmure `2.1.0`, Firefox `161`.

## Goal

Get a written transcription of a Meet meeting, with the time and name of each person, with no
recording to keep, no LLM and no noticeable extra load on the NAS. The transcription is done by
Murmure, on the computer of the person who requests it.

## Decided with the maintainer

- Just a transcription: no video recording, no LLM summary.
- Transcription by **Murmure**, locally.
- **Browser extension** rather than a program to install.
- The extension **joins the meeting as a visible participant**, which makes it explicit to everyone.
- **Separate project** from MaSuite, **local** repository for now.
- First version: **Firefox and LaSuite Meet only**.
- Arrival message in the chat that **cannot be disabled** and is reassuring: local transcription, done
  with Murmure, link included.
- Screen share audio **ignored**.

## Feasibility trial (2026-12-12)

Two simulated participants (synthetic voices), Meet from the MaSuite sandbox, headless Firefox.

| Check | Result |
|---|---|
| Join as guest, public room | Yes |
| Join through the waiting room, restricted room | Yes, admission simulated on the server side |
| Visible in Meet as "Transcription (Alex)", microphone muted | Yes ([screenshot](trial-meet-view.png)) |
| One named audio stream per participant | Yes, including when two people talk at the same time |
| Extension request accepted by Murmure | 403 as is, accepted once `Origin` is removed |
| Delay between the end of a chunk and its text | 0.2 to 1.2 s |
| Quality | 2 errors out of 12 chunks, both on short sentences |

The two errors ("Oui" → "okay", "On fait ça mardi" → "on fait samardi") do not appear when the
same files are sent directly to Murmure: the loss comes from the path (meeting compression,
splitting or audio conversion).

**Not tested:** real voices and ordinary microphones, long meeting, chat, extension button, Meet
on the NAS over HTTPS.

Measurements from another session on this computer (real dictation): 0.35 to 0.55 s of computation per
second of audio, about 4% word errors on read French, 600 to 800 MB of memory for Murmure.

## Behavior

### Scope

- Firefox 142 or later, on desktop. LaSuite Meet only.
- Out of scope: Chrome, sending to Docs, summary, translation, Jitsi, Zoom, Teams, Google Meet,
  computer audio, audio recording.

### Flow

1. In a Meet tab, click the extension button. The first time an instance is used, Firefox asks
   for permission to access that address.
2. A "Transcription" tab opens, with the room name, the Murmure status and a reminder:
   inform the participants and get their consent.
3. Click **Start**: the extension joins the room. If the room has a waiting room, it waits for the
   host to admit it.
4. It posts in the chat, always (no setting to disable it):

   > Hello, I am transcribing this meeting on behalf of <name>. The transcription is done on their
   > computer with the free software Murmure. The audio is neither kept nor sent to an external
   > transcription service. Learn more about Murmure: https://github.com/Kieirra/murmure

   (Link last and without a final period: Meet includes punctuation in the link. Message shortened
   by the maintainer on 2026-12-15.)

   If sending fails, the transcription does not start and the extension leaves the room.
5. The text is displayed as it comes.
6. Click **Stop**: it leaves the room, finishes the queue and offers **Export**.

The "Transcription" tab and Murmure must stay open for the whole meeting.

### Settings

| Setting | Default |
|---|---|
| Name of the person transcribing | empty, asked on first use |
| Murmure address | `http://127.0.0.1:4800` (port can be changed, host fixed) |

The participant is called "Transcription (<name>)".

### Joining the room

- Meet calls: `POST /api/v1.0/rooms/<room>/join/`, then, without direct access,
  `POST /api/v1.0/rooms/<id>/request-entry/` every second (the spot expires after 6 s without a call).
  Entry denied: message and stop.
- Always **as a guest** (`credentials: "omit"`). Meet gives the same LiveKit identity to all
  connections of an account: using the user's own could kick them out of their own meeting.
- Publishes neither audio nor video, and subscribes only to microphones: screen share audio
  is ignored.
- These are the internal calls of the Meet interface, not a guaranteed public API: a Meet update
  may require an adaptation.

### Splitting and transcription

- One splitter per participant, on silences; chunks of at most 28 s (Murmure's memory grows with
  duration).
- Audio converted to 16 kHz mono WAV, with a real resampling filter (the trial used a simple
  average).
- Single queue, because Murmure handles one request at a time. The queue length is displayed.
- Murmure returns only text: the time and name come from the extension. Sorted by the time speech
  started, not by the order in which texts arrive.
- Murmure unreachable: chunks stay in the queue, a message says so, automatic retry. Beyond
  30 minutes of pending audio, the oldest are dropped and replaced with "[not transcribed]".

### Export

Markdown file `YYYY-MM-DD-HHMM-<room>.md`, downloaded by Firefox:

```markdown
# Meeting abc-defg-hij, 2026-12-12

Start 14:00, end 14:45. Participants: Claire, Marc, Alex.
Automatic transcription by Murmure, not proofread.

**14:02 Claire:** Hello everyone, let's start with next week's budget.

**14:02 Marc:** Yes.
```

Consecutive turns by the same person, less than 30 s apart, are grouped. The chat is not
exported.

### Data and security

- The text is saved in the extension's local storage after each chunk. After the tab is reloaded,
  it can still be exported; audio not yet transcribed is lost.
- Deleted with a **Delete** button, or when the next transcription starts, after
  confirmation.
- The extension never writes audio to disk. Murmure goes through a temporary WAV file
  (`/tmp/murmure-….wav`), deleted at the end of the transcription according to its code; it could
  remain if Murmure stops abruptly.
- Removing the `Origin` header is limited to this extension's requests to the Murmure address.
  Murmure's blocking stays active for web pages.
- Permissions: access to `127.0.0.1`; access to each Meet instance requested on first use, never to
  all sites. No telemetry, no other server contacted.
- All libraries are bundled in the extension, nothing is downloaded at runtime.

### Code structure

Two parts, so that another source can be added later without rewriting the rest:

| Part | Role |
|---|---|
| Meet source | Join the room; provide the participants and their audio |
| Core | Splitting, queue to Murmure, display, saving, export |

No other source is prepared in this version. JavaScript without a framework; only runtime
dependency: `livekit-client` (Apache-2.0).

### Installation

- Development: temporary loading through `about:debugging`.
- Use: extension signed by Mozilla in **unlisted** mode (not in the public catalog). This
  requires a Mozilla account for the maintainer and sending the code to Mozilla: **to be confirmed before any
  submission**.

## Acceptance criteria

- Automated tests: splitting, WAV conversion, queue, Murmure unavailable, sorting,
  grouping and export.
- The arrival message is visible in the Meet chat, with a clickable link; no chunk is
  transcribed before it is sent.
- MaSuite sandbox: public room and waiting room, two simulated participants, simultaneous
  speech, tab reload, Murmure stopped then restarted.
- Short sentences: on a set of at least 20 sentences under 3 s passed through Meet, no more
  errors than sending the same files directly to Murmure, within two sentences.
- Meet on the NAS, for real, at least two people for 30 minutes: no chunk lost, correct names,
  text judged usable by the maintainer.

## Other services (studied, not selected)

| Service | Finding as of 2026-12-12 |
|---|---|
| Jitsi Meet | Likely with another source, not tested |
| Zoom | Official per-participant audio stream, but requires a Zoom app and access to obtain |
| Teams | Detects external bots, waiting room or blocking depending on the organization |
| Google Meet | Audio API closed on 2027-01-15 |

Universal alternative: capture the computer audio and the microphone, distinguishing only "Me" and
"Others".

## Open questions

1. Project **license**: MIT, decided by the maintainer on 2026-12-17. Murmure is AGPL-3.0,
   but it is only called through its local API, with no code reused.
   Credits in the settings page (2026-12-15): Murmure and Kieirra, link to the repository and to
   the downloads.
2. **Signing by Mozilla**: account and code submission to be confirmed before permanent installation.
   Trials use temporary loading.

## Amendment 1: name, design and list of transcriptions

Status: approved by the maintainer on 2026-12-12. Replaces the corresponding points above.
Starting mockup: [docs/mockup/index.html](mockup/index.html) (settings moved since).

First real trial by the maintainer on 2026-12-12: two people, less than 30 minutes, complete export,
usable text with a few misses due to audio quality.

- **Name and icon:** Brouhaha; Murmure's wave in a puzzle piece.
- **Name of a transcription:** meeting name provided by Meet. Meet puts the room code in it
  (`abc-defg-hij`): in that case "Meeting abc-defg-hij". Can be renamed during and after the meeting.
- **Header:** name, day and date, start and end times, platform, meeting code,
  participants. Meet only provides a display name (no separate first and last name) and **no email**.
- **Main page:** transcription in progress; list of transcriptions (name, date, time) with
  Show, Download and Delete (with confirmation). No settings on this page.
- **Transcription page:** header, text, Rename and Download.
- **Settings:** shown alone, in place of everything, on first use; afterwards on a separate page
  ("Settings" link). Name, Murmure port with a Test button, automatic deletion.
- **Several transcriptions kept:** starting a new one no longer deletes the previous one.
- **File:** `YYYY-MM-DD-HHMM-<name>.md`, without characters forbidden in a file name.
- **Automatic deletion:** after x days since the end of the meeting, 0 = never (default).
  Checked when Firefox starts and when the page opens; never on the one in progress.
- **Paragraphs:** turns by the same person are split after 3 s of silence; beyond
  30 s of speech, at the first pause (about 0.8 s). Replaces grouping within 30 s.
- **Meeting block:** it also shows messages (waiting room, stop, errors). The Brouhaha icon
  is animated there while listening, still if the system asks for reduced motion.
- **Live text:** not in this block, but in the transcription page, opened by a button.
  Renaming is done there once the meeting is over.
- **Delete all:** in the settings, with confirmation; the transcription in progress is kept.
- **Desktop Firefox only:** no `gecko_android` in the manifest.
- **Publisher:** Tektory; id `brouhaha@tektory`.
- **Data declared to Firefox:** name (`personallyIdentifyingInfo`), voice and chat message
  (`personalCommunications`), because they leave Firefox for Meet or for Murmure.
- **Buttons:** outline icons with a tooltip; the label stays visible for Start, Stop,
  Test and Save.
- **Chat message:** posted only once, when the extension arrives.

## Amendment 2: Google Meet

Status: **approved by the maintainer on 2026-12-12**. Teams is postponed: the measurement awaits an invitation.

### Measurements in real meetings (2026-12-12, tab measuring tool, not published)

| Question | Result |
|---|---|
| Is the audio accessible from the tab? | Yes, up to 3 tracks with audio in the same call |
| One track per person? | No: Google Meet puts voices on them in turn |
| One audio identifier per person? | Yes, but missing about 60% of speaking time, and it changes when the person comes back |
| Does the tile of the person speaking move? | Yes: 89 to 100% of the time when the identifier is present, 78% otherwise |

Not measured: simultaneous voices (only 0.2 s), reading names, local microphone audio.

### How it works

- **Detection:** `meet.google.com` is recognized from the address when the icon is clicked and is no
  longer mistaken for La Suite Meet. Platform shown: "Google Meet". A single button, no choice to make.
- **Permission:** Firefox asks for access to `meet.google.com` on first use, not at installation.
  The **meeting tab must then be reloaded once**. Permission added to the manifest: `scripting`.
- **In the tab:** once access is granted, a script loads every time Google Meet opens.
  It listens to nothing before "Start".
- **Invisible listening**, decided by the maintainer on 2026-12-12: no participant added, nothing posted in
  the chat. In return, before each meeting:
  - message to paste in the chat, with a Copy button;
  - checkbox "I have informed the participants and obtained their consent", required to start.
- **Other people's voices:** name shown on the tile that moves during speech. When in doubt:
  "Someone".
- **User's voice:** audio sent by the tab to Google Meet, under the name from the settings. Microphone
  muted in Google Meet: nothing is transcribed. No second microphone access request.
- **Grouping by display name:** a person who comes back keeps their name. Two people with the same
  name are merged.
- **Screen share audio:** ignored if Google Meet allows telling it apart, to be checked.
- **End:** Stop button, or as soon as the call is left, or the tab closed or reloaded.
- **Unchanged:** Murmure, splitting, paragraphs, export, list, settings and La Suite Meet.

Message to paste:

> Hello, I am transcribing this meeting. The transcription is done on my computer with the free
> software Murmure (https://github.com/Kieirra/murmure). The audio is neither kept nor sent to an
> external transcription service.

(Message shortened by the maintainer on 2026-12-15, the same as for Jitsi Meet, amendment 5.)

### Limitations

- Names depend on the Google Meet page, which may change without notice. In that case, the text
  continues with "Someone".
- Google Meet in desktop Firefox only.

### Planned checks

1. Isolated tests: address detection, name choice, grouping by name.
2. Local page simulating Google Meet, with no audible sound.
3. Real meeting with the maintainer: two other people, simultaneous voices, muted microphone, leaving and
   coming back.
   Done by the maintainer on 2026-12-17: everything works.

## Amendment 3: icon menu

Status: approved by the maintainer on 2026-12-13, to avoid starting a transcription with an accidental click.
Replaces step 1 of the flow, the click on **Start** in step 3, and "A single button, no
choice to make" from amendment 2.

- **Click on the icon:** no longer opens anything directly; a small menu appears.
- **Recognized meeting tab**, no transcription in progress: "Meeting `abc-defg-hij`" and
  **Start transcription**, which starts right away, with no click on Start. The Brouhaha tab
  opens in the background: the meeting stays displayed, and the menu switches to the live block, or
  shows the error if starting fails. Permission on first use: unchanged. On first
  use, the tab opens in the foreground, on the settings.
  - La Suite Meet: the reminder "Inform the participants and get their consent. A message will be
    posted in the chat." above the button.
  - Google Meet: the message to paste, the Copy button and the checkbox "I have informed the
    participants and obtained their consent"; the button stays greyed out until it is checked. If the
    meeting tab must be reloaded, nothing starts: the page asks for it, as before.
- **Transcription in progress:** the menu mirrors the page block, updated live: wave, name,
  platform and start time, participants, status message (except the instructions "Keep this tab and Murmure open…"
  and "Show the live text with 👁", page only; the first one highlighted under "Conversation in progress",
  out of the block; waiting room, errors and end still shown), and the buttons Show live text,
  Rename and Stop, which act on the page's transcription. Rename and Show
  on the left, Stop on the right.
- **Other tab**, no transcription in progress: "No meeting in this tab" and
  **Open Brouhaha** (list of transcriptions), like the previous click.
- **Not set up yet** (2026-12-17): the Start and Open Brouhaha buttons read **Set up**, with the
  settings icon; the click is unchanged (settings first, then start or list).
- **Reloading the Brouhaha page:** does not restart the transcription.
- **Reused tabs:** starting, Open Brouhaha and showing a transcription's text
  reuse the tab already open for that page instead of opening another one.

## Amendment 4: languages

Status: approved by the maintainer on 2026-12-13.

- **Languages:** those of the Murmure interface (`use-language-state.ts`, December 2026): English,
  French, German, Spanish, Italian, Polish, Portuguese (from Portugal, like Murmure).
- **Choice:** Firefox's language, with no setting; English for any other language, like Murmure.
- **Translated:** the interface (pages, menu, settings, messages, name and description in Firefox), the
  chat message, the name shown in La Suite Meet ("Transcription (name)") and the exported file
  (labels, dates, "Meeting abc-defg-hij"). A transcription keeps the language it was created in.
- **Terms:** Murmure's in each language (Extensions > Local API, Copy, Rename,
  Save, Settings…); same register as Murmure: formal address in German and Portuguese,
  informal address in Spanish, Italian and Polish.
- **Translations:** written by Claude, to be reviewed by native speakers before release.
- **Files:** `extension/_locales/<language>/messages.json`; English is the reference (changed by the maintainer on 2026-12-15).

## Amendment 5: Jitsi Meet

Status: **approved by the maintainer on 2026-12-15**. Removes "Jitsi" from the out-of-scope list.
Reference versions: Jitsi Meet `stable-11509-2` (docker-jitsi-meet), Firefox `161`.

### Measurements on the Jitsi bench (2026-12-15, [bench](../bench/jitsi/README.md))

Local Jitsi, three simulated participants (Piper voices), one observer equipped with the tab measurement tool.

| Question | Result |
|---|---|
| Is the audio accessible from the tab? | Yes |
| One track per person? | Yes: 3 tracks with audio for 3 voices, plus one silent track |
| Simultaneous voices separated? | Yes: 1.4 s measured on two tracks for 2.3 s expected |
| Does the track carry the person's identifier? | No: tracks named `remote-audio-N` |
| Does the page link the track to the person? | Yes: Jitsi's `APP` object gives, for each participant, their name and audio track |
| Does the tile of the person speaking move? | Yes: 81 to 93% of speaking time |

Not measured: `meet.jit.si` and other real instances, two-person meeting (Jitsi then often connects
the devices directly), real voices, local microphone audio, screen sharing.

### How it works

- **Detection:** when the icon is clicked, if the address is neither Google Meet nor a La Suite Meet room,
  the extension checks whether the page is Jitsi Meet (Jitsi's `APP` object), thanks to the access granted by the
  click. Any instance is recognized (decided by the maintainer on 2026-12-15), `meet.jit.si` as a
  hosted instance. Platform shown:
  "Jitsi Meet". Room shown: the Jitsi room name.
- **Permission:** Firefox asks for access to the instance on first use, as for La Suite Meet.
  No tab reload: tracks are read in the page at start, without waiting for
  Jitsi to open its connections.
- **Listening in the tab**, like Google Meet: no participant added.
- **Message in the chat,** decided by the maintainer on 2026-12-15: posted automatically at start by
  the tab, therefore under the user's name in Jitsi, always (no setting). If sending
  fails, the transcription does not start. Reminder above the button, as for La Suite Meet:
  "Inform the participants and get their consent. A message will be posted in the chat."

  > Hello, I am transcribing this meeting. The transcription is done on my computer with the
  > free software Murmure (https://github.com/Kieirra/murmure). The audio is neither kept nor sent to
  > an external transcription service.

  (Message shortened by the maintainer on 2026-12-15. The Jitsi chat does not include the closing parenthesis in the
  link.)

- **Other people's voices:** one track per person, named after Jitsi. A person who joins during the
  meeting: taken into account when they arrive. Unknown name: "Someone".
- **User's voice:** their microphone in Jitsi, under the name from the settings. Microphone muted in Jitsi:
  nothing is transcribed. No second microphone access request.
- **Grouping by display name:** like Google Meet (a person who comes back keeps their name; two
  identical names are merged).
- **Screen share audio:** ignored if Jitsi tells it apart from the microphone, to be checked.
- **End:** Stop button, or as soon as the meeting is left, or the tab closed or reloaded.
- **Unchanged:** Murmure, splitting, paragraphs, export, list, settings, icon menu, languages,
  La Suite Meet and Google Meet.

### Limitations

- `APP` is the internal object of the Jitsi page, not a guaranteed public API: a Jitsi update
  may require an adaptation, as for Meet.
- Jitsi embedded in another site (frame): out of scope.
- Desktop Firefox only.

### Planned checks

1. Isolated tests: Jitsi detection, reading tracks and names, chat message.
2. Jitsi bench, step 2: Brouhaha instead of the measurement tool. Passes if each line has the right
   name, if the order is respected, and if the text has no more errors than sending the same
   files directly to Murmure, within two sentences. Plus a run with two participants.
3. Real meeting with the maintainer on `meet.jit.si` or another instance: two other people, simultaneous
   voices, muted microphone, leaving and coming back.

Results as of 2026-12-15:

- Jitsi bench (step 2): passed. All 8 lines transcribed, right names, order respected, no more
  errors than sending directly to Murmure. Fix made to get there: a track that receives
  nothing (Jitsi sends nothing when someone is silent) is passed to the splitter as silence.
- Real meeting on `meet.jit.si`, two people: message posted in the chat, right names, simultaneous
  voices correct according to the maintainer. A first start had failed ("The operation was aborted"),
  without happening again afterwards; cause unknown, the details are now written to the tab's
  console.
- Still to check for real: three people, muted microphone, leaving and coming back.

## Amendment 6: automatic end on La Suite Meet

Status: approved by the maintainer on 2026-12-17, after a meeting left by its only participant while
Brouhaha, a participant of its own, kept transcribing.

On La Suite Meet, besides Stop and a disconnection not requested, the transcription ends when:

- **everyone has left:** no other participant in the room for 30 seconds. Message: "Everyone has left
  the meeting.";
- **the user has left:** the participant named as in the settings left and has not come back within
  30 seconds, even if others remain. Message: "You have left the meeting.";
- **the meeting tab is closed** ("The meeting tab has been closed.") or goes to another address of the
  Meet instance than the room ("You have left the meeting."). Addresses outside the instance are not
  seen (no `tabs` permission).

The 30 seconds absorb a reload of the meeting tab or a network cut. Only departures count: Brouhaha
alone in the room from the start keeps waiting.

