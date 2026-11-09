// Preferences > UI Customization > Date/Time: a locale and
// four formats written with moment-style tokens (DD/MM/YYYY, h:mm A, …).
// An empty format uses the locale's own style.

const config = { locale: '', date: '', word: '', dateTime: '', verbose: '' };
export const setDateConfig = (c) => Object.assign(config, c);
export const dateConfig = () => ({ ...config });

const loc = () => config.locale || undefined;

// The locale's style for each format when none is set.
const DEFAULTS = {
  date: { dateStyle: 'short' },
  word: { dateStyle: 'long' },
  dateTime: { dateStyle: 'short', timeStyle: 'short' },
  verbose: { dateStyle: 'long', timeStyle: 'short' },
};

// Longest tokens first so "MMMM" isn't read as "MM" + "MM". Text in [brackets]
// is kept as it is.
const TOKENS = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a/g;

function part(d, opts) {
  return new Intl.DateTimeFormat(loc(), opts).format(d);
}

export function formatPattern(sec, pattern) {
  const d = new Date(sec * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const h12 = d.getHours() % 12 || 12;
  const ampm =
    new Intl.DateTimeFormat(loc(), { hour: 'numeric', hour12: true })
      .formatToParts(d)
      .find((p) => p.type === 'dayPeriod')?.value ?? (d.getHours() < 12 ? 'AM' : 'PM');
  return pattern.replace(TOKENS, (t, literal) => {
    if (literal !== undefined) return literal;
    switch (t) {
      case 'YYYY':
        return String(d.getFullYear());
      case 'YY':
        return String(d.getFullYear()).slice(-2);
      // The month as written next to a day (Greek "13 Οκτωβρίου", not "Οκτώβριος").
      case 'MMMM':
        return (
          new Intl.DateTimeFormat(loc(), { month: 'long', day: 'numeric' })
            .formatToParts(d)
            .find((p) => p.type === 'month')?.value ?? part(d, { month: 'long' })
        );
      case 'MMM':
        return part(d, { month: 'short' });
      case 'MM':
        return pad(d.getMonth() + 1);
      case 'M':
        return String(d.getMonth() + 1);
      case 'DD':
        return pad(d.getDate());
      case 'D':
        return String(d.getDate());
      case 'dddd':
        return part(d, { weekday: 'long' });
      case 'ddd':
        return part(d, { weekday: 'short' });
      case 'HH':
        return pad(d.getHours());
      case 'H':
        return String(d.getHours());
      case 'hh':
        return pad(h12);
      case 'h':
        return String(h12);
      case 'mm':
        return pad(d.getMinutes());
      case 'm':
        return String(d.getMinutes());
      case 'ss':
        return pad(d.getSeconds());
      case 's':
        return String(d.getSeconds());
      case 'A':
        return ampm.toUpperCase();
      case 'a':
        return ampm.toLowerCase();
      /* c8 ignore next 2: every token the pattern matches has its case */
      default:
        return t;
    }
  });
}

// kind: 'date' | 'word' | 'dateTime' | 'verbose'
export function formatDate(sec, kind = 'dateTime', override) {
  const pattern = override ?? config[kind];
  if (pattern) return formatPattern(sec, pattern);
  try {
    return part(new Date(sec * 1000), DEFAULTS[kind]);
  } catch {
    return new Date(sec * 1000).toLocaleString();
  }
}

// Locales offered in the picker, each shown with today's date in it.
export const LOCALES = [
  'af',
  'ar',
  'bg',
  'bn',
  'ca',
  'cs',
  'cy',
  'da',
  'de',
  'de-AT',
  'de-CH',
  'el',
  'en',
  'en-AU',
  'en-CA',
  'en-GB',
  'en-IE',
  'en-IN',
  'en-NZ',
  'en-US',
  'eo',
  'es',
  'es-MX',
  'et',
  'eu',
  'fa',
  'fi',
  'fil',
  'fr',
  'fr-CA',
  'fr-CH',
  'ga',
  'gl',
  'he',
  'hi',
  'hr',
  'hu',
  'hy',
  'id',
  'is',
  'it',
  'ja',
  'ka',
  'kk',
  'ko',
  'lt',
  'lv',
  'mk',
  'ms',
  'nb',
  'nl',
  'nl-BE',
  'nn',
  'pl',
  'pt',
  'pt-BR',
  'ro',
  'ru',
  'sk',
  'sl',
  'sq',
  'sr',
  'sv',
  'sw',
  'ta',
  'th',
  'tr',
  'uk',
  'ur',
  'uz',
  'vi',
  'zh-CN',
  'zh-HK',
  'zh-TW',
];

export function localeName(code) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}
