import { language, t } from "./i18n.js";

// A chunk keeps 0.7 s of silence at the end and 0.3 s at the start: a 2 s gap = 3 s of silence
const GAP = 2000; // ms between two chunks of the same paragraph
const LONG = 30 * 1000; // ms: beyond that, the first pause is enough to change paragraph
const PAUSE = 100; // ms: below that, chunk cut in the middle of speech

const two = (n) => String(n).padStart(2, "0");
export const time = (t) => {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
const escape = (s) => s.replace(/\s+/g, " ").replace(/[\\`*_[\]<>#]/g, "\\$&");

const sameParagraph = (g, c) => {
  const gap = c.start - g.end;
  return g.identity === c.identity && gap < (g.end - g.start > LONG ? PAUSE : GAP);
};

/** Sorts by start of speech and groups into paragraphs, separated by silences */
export function group(chunks) {
  const groups = [];
  // empty text: Murmure heard nothing; pending: not transcribed yet
  const ready = chunks.filter((c) => c.text !== "" && !c.pending);
  for (const c of ready.sort((a, b) => a.start - b.start)) {
    const text = c.text ?? t("notTranscribed");
    const g = groups.at(-1);
    if (g && sameParagraph(g, c)) {
      g.text += ` ${text}`;
      g.end = Math.max(g.end, c.end);
    } else {
      groups.push({ identity: c.identity, name: c.name, start: c.start, end: c.end, text });
    }
  }
  return groups;
}

const DAY = { weekday: "long", day: "numeric", month: "long", year: "numeric" };

/** "Friday, December 11, 2026, 10:00 to 10:42" */
export function when(tr) {
  const day = new Intl.DateTimeFormat(language(), DAY).format(tr.start);
  const Day = `${day[0].toUpperCase()}${day.slice(1)}`;
  return tr.end
    ? t("when", Day, time(tr.start), time(tr.end))
    : t("whenInProgress", Day, time(tr.start));
}

/** Header information, shared by the page and the file */
export const metadata = (tr) => [
  [t("date"), when(tr)],
  [t("platform"), tr.platform],
  [t("meetingTitle"), tr.room],
  [t("participants"), tr.participants.join(", ")],
];

export function toMarkdown(tr) {
  const header = [
    `# ${escape(tr.name)}`,
    "",
    ...metadata(tr).map(([key, value]) => `- ${t("field", key, escape(value))}`),
    "",
    t("notProofread"),
  ];
  const body = group(tr.chunks).map(
    (g) => `\n**${time(g.start)} ${t("speaker", escape(g.name))}** ${g.text}`,
  );
  return `${[...header, ...body].join("\n")}\n`;
}

export function fileName(t) {
  const d = new Date(t.start);
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const name = t.name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${day}-${two(d.getHours())}${two(d.getMinutes())}-${name || t.room}.md`;
}
