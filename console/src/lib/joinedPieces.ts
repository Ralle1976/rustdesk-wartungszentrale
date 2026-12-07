// A word joined by hyphens — "Dienst-Neustart", "srv-prod-01", "3D-Taste" — is one word to a reader. The line
// breaks of a page may end before it or after it, not inside it: a line that ends on "srv-prod-" has the reader put
// the figure together by hand. The pieces of a line come back in order: the text between the words, and between
// those every word that stays whole. The words themselves are not changed, so that a line copies and reads out as
// it was written.
const JOINED = /\S*[^\s-]-[^\s-]\S*/g;
// A chain too long for a line of the panel breaks like any other word: held, it would push past the edge.
const LONGEST = 24;

export function joinedPieces(text: string): string[] {
  const pieces: string[] = [];
  const joined = new RegExp(JOINED.source, 'g');
  let end = 0;
  for (let match = joined.exec(text); match !== null; match = joined.exec(text)) {
    if (match[0].length > LONGEST) continue;
    pieces.push(text.slice(end, match.index), match[0]);
    end = match.index + match[0].length;
  }
  pieces.push(text.slice(end));
  return pieces;
}
