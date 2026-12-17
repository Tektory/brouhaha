import { $, element, paragraphs, rename, download } from "./common.js";
import { metadata } from "./core/export.js";
import { t as tr } from "./core/i18n.js";
import { save, read } from "./core/storage.js";

const id = new URLSearchParams(location.search).get("id");
let t = await read(id);

function show() {
  const page = document.documentElement;
  const atBottom = innerHeight + scrollY >= page.scrollHeight - 40;
  document.title = $("name").textContent = t?.name ?? tr("noLongerExists");
  $("live").hidden = !t || Boolean(t.end);
  // In progress: the Brouhaha page is the one writing, renaming happens there
  $("rename").hidden = !t?.end;
  $("download").hidden = $("metadata").hidden = !t;
  $("metadata").replaceChildren(
    ...(t ? metadata(t) : []).flatMap(([key, value]) => [
      element("dt", { textContent: key }),
      element("dd", { textContent: value }),
    ]),
  );
  $("text").replaceChildren(...paragraphs(t?.chunks ?? []));
  // Follows the live text, unless the reader has scrolled up
  if (t && !t.end && atBottom) scrollTo(0, page.scrollHeight);
}

browser.storage.onChanged.addListener((changes) => {
  if (!changes[id]) return;
  t = changes[id].newValue ?? null;
  show();
});
$("download").addEventListener("click", () => download(t));
$("rename").addEventListener("click", () =>
  rename($("name"), async (name) => {
    // Read again: deleted from the list in the meantime, do not recreate it
    const current = await read(id);
    if (current) await save({ ...current, name });
  }),
);
show();
