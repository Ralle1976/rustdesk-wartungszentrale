import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CopyBox } from './copy-box';

const box = (value: string): string => {
  const html = renderToStaticMarkup(createElement(CopyBox, { label: 'Adresse', value }));
  return html.slice(html.indexOf('<pre'), html.indexOf('</pre>'));
};

// What the reader sees: the box without its markup and its escaping.
const text = (value: string): string =>
  box(value)
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

const breakHints = (value: string): number => (box(value).match(/<wbr\s*\/?>/g) ?? []).length;

// The groups of a checksum, as the reader sees them: the markup of the groups gone, the break in their place.
const groups = (value: string): string =>
  box(value).replace(/^<pre[^>]*>/, '').replace(/<span[^>]*>/g, '').replace(/<\/span>/g, '');

const CHECKSUM = '523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249';

describe('CopyBox', () => {
  it('offers every slash of an address as the place to break and changes nothing else', () => {
    const value = 'http://localhost:3100/api/auth/sso/callback';
    expect(breakHints(value)).toBe(5);
    expect(text(value)).toBe(value);
  });

  it('offers the slashes of a path inside a command', () => {
    expect(breakHints('node deploy/customer-package/build.mjs --host <zone-host>')).toBe(2);
  });

  it('keeps every piece of a path between its slashes whole, so that no line ends at the dash of a file name', () => {
    const value = 'node deploy/customer-package/build-combined-package.mjs --host <zone-host>';
    expect(box(value)).toMatch(/<span class="[^"]*copyPart[^"]*">build-combined-package\.mjs<\/span>/);
    // Every word without a slash is a piece of its own; the placeholder is not, it has its own class.
    expect(box(value).match(/copyPart/g)).toHaveLength(5);
    expect(breakHints(value)).toBe(2);
    expect(text(value)).toBe(value);
  });

  it('keeps a placeholder in angle brackets whole, so that it goes to the line below and is not cut at its dash', () => {
    const value = 'qr.mjs --host <zone-host> --key <pub-key>';
    expect(box(value)).toMatch(/<span class="[^"]*copyWhole[^"]*">&lt;pub-key&gt;<\/span>/);
    expect(text(value)).toBe(value);
  });

  it('offers a checksum, which has no slash, a break after every eighth figure', () => {
    expect(breakHints(CHECKSUM)).toBe(7);
    expect(groups(CHECKSUM).replace(/<wbr\s*\/?>/g, ' ')).toBe(CHECKSUM.match(/.{8}/g)?.join(' '));
    // Eight figures are one group of their own with air to the next: a line that ends after a group does not pass
    // for the end of the checksum.
    expect(box(CHECKSUM).match(/<span class="[^"]*copyGroup[^"]*">/g)).toHaveLength(8);
    expect(box(CHECKSUM).match(/copyWhole/g)).toBeNull();
    expect(text(CHECKSUM)).toBe(CHECKSUM);
    // Eight groups fill two rows of four: none is left alone in a row. A command gets no grid.
    expect(box(CHECKSUM)).toMatch(/<pre class="[^"]*copyGroups/);
    expect(box('qr.mjs --host <zone-host>')).not.toMatch(/copyGroups/);
  });

  it('leaves a short figure group, which fits in every box, without a place to break', () => {
    expect(breakHints('deadbeef')).toBe(0);
    expect(text('deadbeef')).toBe('deadbeef');
  });
});
