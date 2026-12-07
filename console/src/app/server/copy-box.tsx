'use client';
import { useState, type ReactNode } from 'react';
import styles from './server.module.css';

const CHECKSUM = /^[0-9a-f]{17,}$/i;

// The browser finds no place to break inside an address or a path and, where the box is too narrow, cuts a word
// in two ("…/sso/ca" and "llback"). Every slash is offered as the place, except between the two of "//". What
// stands between two slashes is one piece and stays whole, a file name with dashes included: a line that ended at
// such a dash (…/build-" and "combined-package.mjs") passed for the end of an argument. A checksum has no slash
// and is offered the place after every eighth figure, the way a person reads it. A word in angle brackets is a
// placeholder to replace: it stays whole and goes to the line below where it does not fit, instead of being cut
// at its dash. The text stays as it was.
function withBreaks(value: string): ReactNode[] {
  return value.split(/(\s+)/).flatMap((word, index) => {
    if (!word || /^\s+$/.test(word)) return [word];
    if (/^<.+>$/.test(word)) return [<span key={index} className={styles.copyWhole}>{word}</span>];
    if (CHECKSUM.test(word)) {
      // The groups stand apart with air, so that a line that ends after one of them does not look like the end of
      // the checksum. The air is not a character: copied by hand, the figures stay as they are.
      const groups = word.match(/.{1,8}/g) ?? [word];
      return groups.flatMap((group, k) =>
        k === groups.length - 1
          ? [<span key={k} className={styles.copyGroup}>{group}</span>]
          : [<span key={k} className={styles.copyGroup}>{group}</span>, <wbr key={`b${k}`} />],
      );
    }
    return word.split('/').flatMap((part, i, parts) => {
      const piece = part ? [<span key={i} className={styles.copyPart}>{part}</span>] : [];
      if (i === parts.length - 1) return piece;
      return parts[i + 1] === '' ? [...piece, '/'] : [...piece, '/', <wbr key={i} />];
    });
  });
}

type Props = {
  // Names the value on the page and for screen readers.
  label: string;
  value: string;
  // The setting that carries the value, for whoever changes it in the environment of the server.
  setting?: string;
  // A sentence that says what to know about the value.
  note?: string;
};

// A value to copy as it is: a command, a checksum, an address. A long one wraps inside its box, so that nothing of
// it is cut off; the button hands out the whole text.
export function CopyBox({ label, value, setting, note }: Props) {
  const [state, setState] = useState<'idle' | 'copied' | 'unavailable'>('idle');

  const copy = async (): Promise<void> => {
    // Browsers hand out the clipboard only in a secure context. Anywhere else the text is marked for copying by hand.
    if (!navigator.clipboard) {
      setState('unavailable');
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('unavailable');
    }
  };

  // Groups that fill whole rows of four stand in a grid (server.module.css); every other value keeps its flowing
  // text.
  const groupCount = CHECKSUM.test(value.trim()) ? (value.trim().match(/.{1,8}/g) ?? []).length : 0;
  const gridded = groupCount >= 8 && groupCount % 4 === 0;

  return (
    <div className={styles.copyBox} role="group" aria-label={label}>
      <div className={styles.copyHead}>
        <span className={styles.copyLabel}>{label}</span>
        <button type="button" className="btn-sm" onClick={() => void copy()}>
          {state === 'copied' ? 'Kopiert' : 'Kopieren'}
        </button>
      </div>
      <pre className={gridded ? `${styles.copyValue} ${styles.copyGroups}` : styles.copyValue} tabIndex={0}>
        {withBreaks(value)}
      </pre>
      {setting ? (
        <p className={styles.setting}>
          <code className={`${styles.mono} ${styles.nowrap}`}>{setting}</code>
        </p>
      ) : null}
      {note ? <p className={styles.rowNote}>{note}</p> : null}
      <p className={`${styles.copyStatus} ${state === 'unavailable' ? styles.copyFailed : ''}`} role="status">
        {state === 'copied'
          ? 'Kopiert.'
          : state === 'unavailable'
            ? 'Automatisches Kopieren geht hier nicht. Markieren Sie den Text und kopieren Sie ihn von Hand.'
            : ''}
      </p>
    </div>
  );
}
