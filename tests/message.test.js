// Message posted or to paste in the chat: text and position of the link depending on the service
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const LANGUAGES = ["fr", "en", "de", "es", "it", "pl", "pt"];
const read = (l) => JSON.parse(fs.readFileSync(new URL(`../extension/_locales/${l}/messages.json`, import.meta.url), "utf8"));
let language = read("fr");
globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
globalThis.browser = {
  i18n: {
    getMessage: (key, args = []) => language[key]?.message.replace(/\$(\d)/g, (_, i) => [].concat(args)[i - 1]) ?? "",
    getUILanguage: () => "fr",
  },
};
const { message, bold } = await import("../extension/common.js");
const LINK = "https://github.com/Kieirra/murmure";

test("Google Meet and Jitsi: lighter message, link in parentheses after Murmure", () => {
  const expected = `Bonjour, je transcris cette réunion. La transcription est faite sur mon ordinateur avec le logiciel libre Murmure (${LINK}). L'audio n'est ni conservé ni envoyé à un service de transcription externe.`;
  assert.equal(message("", "google"), expected);
  assert.equal(message("", "jitsi"), expected);
});

test("La Suite Meet: user's name, link last and without a period", () => {
  const m = message("Alex", "lasuite");
  assert.match(m, /^Bonjour, je transcris cette réunion à la demande de Alex\. La transcription est faite sur son ordinateur/);
  assert.ok(m.endsWith(` ${LINK}`));
});

test("each language: link in parentheses for tabs, last for La Suite Meet", () => {
  for (const l of LANGUAGES) {
    language = read(l);
    assert.ok(message("", "jitsi").includes(`Murmure (${LINK}).`), l);
    assert.ok(message("Alex", "lasuite").endsWith(LINK) && message("Alex", "lasuite").includes("Alex"), l);
  }
  language = read("fr");
});

test("settings: Murmure credits, links to GitHub and downloads, texts in each language", () => {
  const page = fs.readFileSync(new URL("../extension/settings.html", import.meta.url), "utf8");
  for (const link of [LINK, `${LINK}/releases/latest`]) assert.ok(page.includes(`<a href="${link}" target="_blank" rel="noreferrer"`), link);
  const keys = [...page.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  for (const k of ["credits", "murmureCredits", "murmureGithub", "downloadMurmure"]) assert.ok(keys.includes(k), k);
  for (const l of LANGUAGES) for (const k of keys) assert.ok(read(l)[k]?.message, `${l}: ${k}`);
  assert.match(read("fr").murmureCredits.message, /Kieirra/);
});

test("settings: separator, then MIT license, links to the source code and to Tipeee, texts in each language", () => {
  const page = fs.readFileSync(new URL("../extension/settings.html", import.meta.url), "utf8");
  const after = page.slice(page.indexOf("</form>"));
  assert.match(after, /^<\/form>\s*<hr \/>/);
  assert.ok(after.includes('<a href="https://github.com/Tektory/brouhaha" target="_blank" rel="noreferrer" data-i18n="sourceCode">'));
  assert.ok(after.includes('<a href="https://fr.tipeee.com/tektory" target="_blank" rel="noreferrer" data-i18n="support">'));
  assert.ok(after.indexOf('data-i18n="sourceCode"') < after.indexOf('data-i18n="support"'));
  assert.ok(after.indexOf('id="license"') < after.indexOf('data-i18n="credits"'));
  for (const l of LANGUAGES) {
    assert.match(read(l).license.message, /MIT/, l);
    assert.equal(read(l).license.message.split("Brouhaha").length, 2, l);
    assert.match(read(l).sourceCode.message, /GitHub/, l);
    assert.ok(read(l).support.message, l);
  }
});

test("bold: the first occurrence of the word in bold, the rest of the text unchanged", () => {
  globalThis.document.createElement = (tag) => ({ tag });
  const e = { textContent: "O Brouhaha é software livre.", replaceChildren(...c) { this.children = c; } };
  bold(e, "Brouhaha");
  assert.deepEqual(e.children, ["O ", { tag: "strong", textContent: "Brouhaha" }, " é software livre."]);
  const other = { textContent: "Nothing", replaceChildren() { throw new Error("changed"); } };
  bold(other, "Brouhaha");
});

test("keep open: on the page only, right under the heading, out of the block; not in the status", () => {
  const page = fs.readFileSync(new URL("../extension/brouhaha.html", import.meta.url), "utf8");
  assert.match(page, /<h2 id="current"[^>]*><\/h2>\s*<p id="keepOpen" class="notice" data-i18n="keepOpen" hidden><\/p>\s*<div class="block">/);
  const menu = fs.readFileSync(new URL("../extension/menu.html", import.meta.url), "utf8");
  assert.ok(!menu.includes("keepOpen"));
  const script = fs.readFileSync(new URL("../extension/brouhaha.js", import.meta.url), "utf8");
  assert.match(script, /\$\("keepOpen"\)\.hidden = !session;/);
  for (const l of LANGUAGES) {
    const { keepOpen, instructions } = read(l);
    assert.match(keepOpen.message, /Murmure.*\.$/, l);
    assert.ok(!instructions.message.includes("Murmure"), l);
  }
});

test("menu: Set up instead of Start or Open as long as Brouhaha is not set up", () => {
  const menu = fs.readFileSync(new URL("../extension/menu.js", import.meta.url), "utf8");
  assert.match(menu, /if \(!\(await readSettings\(\)\)\) \{\n\s*for \(const b of \[\$\("start"\), \$\("open"\)\]\) b\.replaceChildren\(icon\("settings"\), t\("configure"\)\);/);
  for (const l of LANGUAGES) assert.ok(read(l).configure?.message, l);
  assert.equal(read("fr").configure.message, "Configurer");
});

test("menu: no instructions in the status of the transcription in progress, other messages kept", () => {
  const menu = fs.readFileSync(new URL("../extension/menu.js", import.meta.url), "utf8");
  assert.match(menu, /writeStatus\(\$\("status"\), live\.status\.eye \? \{\} : live\.status\);/);
  const page = fs.readFileSync(new URL("../extension/brouhaha.js", import.meta.url), "utf8");
  assert.match(page, /status\(tr\("instructions"\), false, true\)/, "the instructions are the only status with the eye");
  assert.equal([...page.matchAll(/status\([^;]*, (true|false), true\)/g)].length, 1);
});
