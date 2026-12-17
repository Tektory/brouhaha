# Brouhaha

Firefox extension that transcribes a LaSuite Meet meeting locally: it joins the room as a
visible participant, receives each person's audio separately and has it transcribed by
[Murmure](https://github.com/Kieirra/murmure), on the computer. No external transcription service.

On Google Meet, it listens to the meeting tab without appearing in it: it is up to the user to inform
the participants (amendment 2 of the contract). Checked on a simulated page and in a real meeting
on 2026-12-17.

On Jitsi Meet (any instance), it also listens to the tab and posts a message in the chat; names
come from Jitsi (amendment 5). Checked on the local Jitsi bench (`bench/jitsi/`) and in a real
two-person meeting on `meet.jit.si` on 2026-12-15.

Status: used successfully in a real two-person meeting on 2026-12-12. Still to be validated on a
30-minute meeting.

## Build and test

```bash
npm ci --ignore-scripts
npm test
npm run build   # dist/brouhaha.xpi
```

## Try it in Firefox

1. In Murmure, enable **Extensions > Local API**.
2. Open `about:debugging#/runtime/this-firefox`, **Load Temporary Add-on**,
   choose `dist/brouhaha.xpi`. To be repeated after each Firefox restart.
3. Open a Meet meeting, click the extension button, then "Start transcription".

## Languages

The extension follows Firefox's language: English, French, German, Spanish, Italian, Polish or
Portuguese, like the Murmure interface; English for other languages. Texts are in
`extension/_locales/<language>/messages.json` (reference: `en`).

## Documents

- [Contract](docs/contract.md): scope, behavior, acceptance criteria.
- [Jitsi bench](bench/jitsi/README.md): automatic validation on a local Jitsi, simulated voices.

## License

[MIT](LICENSE). Murmure (AGPL-3.0) is only called through its local API; none of its code is
reused.
