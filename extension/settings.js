import { $, bold } from "./common.js";
import { t, tn } from "./core/i18n.js";
import { Murmure, allowMurmure } from "./core/murmure.js";
import { closeInterrupted, writeSettings, readSettings, list, remove } from "./core/storage.js";

const next = new URLSearchParams(location.search).get("next"); // first use
const settings = await readSettings();
$("name").value = settings?.name ?? "";
const preview = () => ($("preview").textContent = t("displayedName", t("guestName", $("name").value.trim() || "xxx")));
$("name").addEventListener("input", preview);
preview();
$("port").value = settings?.port ?? 4800;
$("days").value = settings?.days ?? 0;
$("welcome").hidden = next === null;

async function test() {
  if (!$("port").reportValidity()) return;
  const port = Number($("port").value);
  await allowMurmure(port);
  const ready = await new Murmure(port).available();
  $("testStatus").textContent = t(ready ? "murmureResponding" : "murmureNotOnPort");
  $("testStatus").className = ready ? "ok" : "alert";
}

async function deleteAll() {
  // No tab is transcribing: interrupted transcriptions must be deleted too
  await navigator.locks.request("transcription", { ifAvailable: true }, (v) => v && closeInterrupted());
  const { length: n } = await list();
  if (!n) {
    $("deleteStatus").textContent = t("nothingToDelete");
  } else if (confirm(tn("confirmDeleteAll", n))) {
    await remove((await list()).map((x) => x.id));
    $("deleteStatus").textContent = tn("deleted", n);
  }
}

$("deleteAll").addEventListener("click", deleteAll);
$("test").addEventListener("click", test);
$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("name").value.trim();
  if (!name) return;
  await writeSettings({ name, port: Number($("port").value), days: Number($("days").value) });
  if (next !== null) location.replace(`brouhaha.html?${next}`);
  else $("status").textContent = t("settingsSaved");
});

bold($("license"), "Brouhaha");
