import { time, fileName, group, toMarkdown } from "./core/export.js";
import { t } from "./core/i18n.js";

export const $ = (id) => document.getElementById(id);

export function element(name, properties = {}, ...children) {
  const e = Object.assign(document.createElement(name), properties);
  e.append(...children);
  return e;
}

// Line icons, 24 x 24
const ICONS = {
  show: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  download: "M12 3v12M7 10.5l5 5 5-5M4 20h16",
  delete: "M4 6.5h16M9 6.5V4h6v2.5M6 6.5 7 21h10l1-14.5M10 11v6M14 11v6",
  rename: "M4 20l1-4.5L16.5 4 20 7.5 8.5 19 4 20ZM14 6.5l3.5 3.5",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  copy: "M9 9h11v11H9ZM5 15H4V4h11v1",
  start: "M8 5v14l11-7L8 5Z",
  stop: "M6 6h12v12H6Z",
};

export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

/** Button reduced to its icon: the label remains as a tooltip and for screen readers */
export function iconButton(name, label, onclick) {
  const b = element("button", { className: `icon ${name}`, title: label, onclick }, icon(name));
  b.setAttribute("aria-label", label);
  return b;
}

// Page texts: data-i18n for the content, data-i18n-title for the tooltip and the label
document.documentElement.lang = t("language");
for (const e of document.querySelectorAll("[data-i18n]")) e.textContent = t(e.dataset.i18n);
for (const e of document.querySelectorAll("[data-i18n-title]")) {
  e.title = t(e.dataset.i18nTitle);
  e.setAttribute("aria-label", e.title);
}
for (const e of document.querySelectorAll("[data-icon]")) e.prepend(icon(e.dataset.icon));

/** Puts the first occurrence of word in bold in the text of element e */
export function bold(e, word) {
  const text = e.textContent, i = text.indexOf(word);
  if (i < 0) return;
  const strong = document.createElement("strong");
  strong.textContent = word;
  e.replaceChildren(text.slice(0, i), strong, text.slice(i + word.length));
}

// Plain-text chats: the address is written out. La Suite Meet includes the following punctuation in
// the link: address last and without a period. Jitsi (checked) and Google Meet: in parentheses.
const MURMURE = "https://github.com/Kieirra/murmure";

/** Message to post or paste in the chat, depending on the service (lasuite, google, jitsi) */
export const message = (name, service) =>
  service === "lasuite" ? t("messageLaSuite", name, MURMURE) : t("messageTab", MURMURE);

/** Status area of the meeting block; eye: ends with the Show live text icon */
export function writeStatus(area, { text = "", alert = false, eye = false } = {}) {
  area.textContent = text;
  area.classList.toggle("alert", alert);
  if (!eye) return;
  const i = icon("show");
  i.removeAttribute("aria-hidden");
  i.setAttribute("role", "img");
  i.setAttribute("aria-label", t("showLiveButton"));
  area.append(i, ".");
}

export function paragraphs(chunks) {
  return group(chunks).map((g) =>
    element(
      "p",
      {},
      element("time", { textContent: time(g.start) }),
      " ",
      element("strong", { textContent: t("speaker", g.name) }),
      ` ${g.text}`,
    ),
  );
}

export function download(tr) {
  const href = URL.createObjectURL(new Blob([toMarkdown(tr)], { type: "text/markdown" }));
  element("a", { href, download: fileName(tr) }).click();
  setTimeout(() => URL.revokeObjectURL(href), 10000);
}

/** Replaces the title with a field; Enter or leaving the field confirms, Escape cancels */
export function rename(title, onConfirm) {
  if (title.hidden) return;
  const field = element("input", { value: title.textContent, maxLength: 120, className: "rename" });
  field.setAttribute("aria-label", t("newName"));
  let closed = false;
  const close = (keep) => {
    if (closed) return;
    closed = true;
    const name = field.value.trim();
    field.remove();
    title.hidden = false;
    if (keep && name && name !== title.textContent) {
      title.textContent = name;
      onConfirm(name);
    }
  };
  field.addEventListener("keydown", (e) => {
    if (e.key === "Enter") close(true);
    if (e.key === "Escape") close(false);
  });
  field.addEventListener("blur", () => close(true));
  title.hidden = true;
  title.after(field);
  field.select();
}
