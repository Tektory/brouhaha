# Brouhaha

Transcribe your online meetings on your own computer, with the name of each person who speaks.

Brouhaha is a Firefox extension. Speech recognition is done by
[Murmure](https://github.com/Kieirra/murmure), running on your computer: the audio is never sent to
an external transcription service, and it is not kept.

## Supported platforms

| Platform | How Brouhaha listens | Participants are informed by |
|---|---|---|
| La Suite Meet | Joins as a visible participant, "Transcription (your name)", and receives each person's audio separately | A message posted in the chat at start |
| Jitsi Meet, any instance | Listens to the meeting tab | A message posted in the chat at start |
| Google Meet | Listens to the meeting tab, without appearing in the meeting | You: a message to paste in the chat, and a consent box to tick before starting |

## Features

- Written transcription with the time and name of each person.
- Live text during the meeting, in a separate tab.
- Export as a Markdown file; rename a transcription during or after the meeting.
- Automatic end on La Suite Meet when everyone, or you, has left the room, or when the meeting tab
  is closed.
- Optional automatic deletion of transcriptions after a number of days.
- Interface in English, French, German, Spanish, Italian, Polish and Portuguese, following Firefox's
  language.

## Requirements

- Firefox 142 or later, on desktop.
- Murmure 2.0.3 or later, with **Extensions > Local API** enabled (tested with Murmure 2.1.0).

## Installation

From Firefox Add-ons: [addons.mozilla.org/firefox/addon/brouhaha](https://addons.mozilla.org/firefox/addon/brouhaha/).

To try a version built from the code, load it as a temporary add-on:

1. Build it (see [Development](#development)).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and choose the
   `.xpi` file. To be repeated after each Firefox restart.

## Usage

1. Start Murmure and enable **Extensions > Local API**.
2. Open the meeting, click the Brouhaha button in the toolbar, then **Set up** the first time: your
   name and the port of Murmure's local API.
3. Click **Start transcription**. On La Suite Meet, the host may have to let Brouhaha in from the
   waiting room.
4. Click **Stop** at the end, then export the transcription.

## Privacy

- The audio goes only from Firefox to Murmure on your computer (`127.0.0.1`), and is not kept.
- Transcriptions and settings stay in Firefox's local storage.
- Declared to Firefox: your name, and the voices and chat message, because they leave Firefox for the
  meeting or for Murmure.

## Limitations

- Google Meet: names are read from the meeting page, which may change without notice; when in doubt,
  the text shows "Someone".
- Not yet validated on meetings longer than 30 minutes.

## Development

```bash
npm ci --ignore-scripts
npm test
npm run build   # dist/brouhaha.xpi
```

- Texts: `extension/_locales/<language>/messages.json` (reference: `en`).
- [Contract](docs/contract.md): scope, behavior, acceptance criteria.
- [Jitsi bench](bench/jitsi/README.md): automatic validation on a local Jitsi, simulated voices.

## Support

If Brouhaha is useful to you, you can support its development on
[Tipeee](https://fr.tipeee.com/tektory).

## License

[MIT](LICENSE). Murmure, by [@Kieirra](https://github.com/Kieirra), is AGPL-3.0; Brouhaha only calls
its local API and reuses none of its code.
