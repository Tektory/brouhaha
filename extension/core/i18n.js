// Interface texts: _locales/<language>/messages.json. Firefox picks the language from its own,
// English by default (default_locale in the manifest).

let read = (key, values) => browser.i18n.getMessage(key, values);

/** Translated text; values: replace $1, $2… */
export const t = (key, ...values) => read(key, values.map(String));

/** Language of the displayed texts, for dates and plurals */
export const language = () => t("language");

/** Text that depends on a number: keys <key>_one, <key>_few, <key>_many, <key>_other depending on the language */
export function tn(key, n) {
  const form = new Intl.PluralRules(language()).select(n);
  return t(`${key}_${form}`, n) || t(`${key}_other`, n);
}

/** For tests, outside Firefox: messages of one language, in the messages.json format */
export function useMessages(messages) {
  read = (key, values) =>
    (messages[key]?.message ?? "").replace(/\$(\d)/g, (_, i) => values[i - 1] ?? "");
}
