/** Language variants that catalogs tack on to the end of film songs. */
const LANGUAGE_TAG = /\s+-\s+(?:tamil|hindi|telugu|malayalam|kannada|english|punjabi|bengali|marathi)(?:\s+version)?\s*$/i;

/**
 * Film songs arrive as `Ik Vaari Aa (From "Raabta")`. Set the song large and
 * the film under it, the way a record sleeve would.
 */
export function splitTitle(raw: string): { title: string; note: string | null } {
  let title = raw.trim();
  let note: string | null = null;
  const film = /\s*[([]\s*from\s+["“”']?([^"“”)\]]+?)["“”']?\s*[)\]]/i.exec(title);
  if (film) {
    note = `from ${film[1]!.trim()}`;
    title = title.replace(film[0], ' ');
  }
  const guest = /\s*[([]\s*(?:feat|ft|featuring|with)\.?\s+([^)\]]+)[)\]]/i.exec(title);
  if (guest) {
    note ??= `with ${guest[1]!.trim()}`;
    title = title.replace(guest[0], ' ');
  }
  title = title
    .replace(/\s*[([]\s*(?:tamil|hindi|telugu|malayalam|kannada)\s*[)\]]/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(LANGUAGE_TAG, '')
    .trim();
  return { title: title || raw.trim(), note };
}

const SCRIPTS: [string, RegExp][] = [
  ['ta', /[\u0B80-\u0BFF]/],
  ['hi', /[\u0900-\u097F]/],
  ['te', /[\u0C00-\u0C7F]/],
  ['ml', /[\u0D00-\u0D7F]/],
  ['kn', /[\u0C80-\u0CFF]/],
  ['bn', /[\u0980-\u09FF]/],
  ['pa', /[\u0A00-\u0A7F]/],
  ['gu', /[\u0A80-\u0AFF]/],
];

/** Language to mark text with, so it gets the right line height and screen reader voice. */
export function langOf(text: string): string | undefined {
  return SCRIPTS.find(([, re]) => re.test(text))?.[0];
}
