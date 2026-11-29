import { describe, expect, it } from 'vitest';
import { detectUrlsInText, prependHttpsToSchemelessUrls } from './urlLinks';
import { renderMfm } from './mfm';
import { detectBlueskyFacets } from '../services/blueskyApi';

describe('urlLinks', () => {
  it('detects both explicit and schemeless URLs', () => {
    const matches = detectUrlsInText('見て https://example.com/a と bsky.app/profile/test.bsky.social と note.com。');
    expect(matches.map((m) => ({ text: m.text, uri: m.uri, hasScheme: m.hasScheme }))).toEqual([
      { text: 'https://example.com/a', uri: 'https://example.com/a', hasScheme: true },
      {
        text: 'bsky.app/profile/test.bsky.social',
        uri: 'https://bsky.app/profile/test.bsky.social',
        hasScheme: false,
      },
      { text: 'note.com', uri: 'https://note.com', hasScheme: false },
    ]);
  });

  it('ignores mentions, emails, hashtags, versions, and bare filenames', () => {
    const matches = detectUrlsInText(
      '@alice.bsky.social user@example.com #tag.sub v5.0.0 3.14 image.png main.ts example.com/image.png'
    );
    expect(matches.map((m) => m.text)).toEqual(['example.com/image.png']);
  });

  it('prepends https:// to schemeless URLs while skipping code and MFM links', () => {
    const input =
      'サイト example.com と https://already.org と `inline.com` と [link.com](https://target.com)';
    expect(prependHttpsToSchemelessUrls(input)).toBe(
      'サイト https://example.com と https://already.org と `inline.com` と [link.com](https://target.com)'
    );
  });

  it('renders schemeless links in renderMfm only when linkifySchemelessUrls is enabled', () => {
    const withOption = renderMfm('テスト example.com です', null, { linkifySchemelessUrls: true });
    expect(withOption).toContain('href="https://example.com"');
    expect(withOption).toContain('>example.com</a>');

    const withoutOption = renderMfm('テスト example.com です');
    expect(withoutOption).not.toContain('<a ');
    expect(withoutOption).toBe('テスト example.com です');
  });

  it('detects schemeless URLs as Bluesky link facets with https:// URI and UTF-8 byte offsets', async () => {
    const text = 'あいう example.com/foo えお';
    const facets = await detectBlueskyFacets(text);
    const encoder = new TextEncoder();
    expect(facets).toHaveLength(1);
    expect(facets[0]).toEqual({
      index: {
        byteStart: encoder.encode('あいう ').length,
        byteEnd: encoder.encode('あいう example.com/foo').length,
      },
      features: [
        {
          $type: 'app.bsky.richtext.facet#link',
          uri: 'https://example.com/foo',
        },
      ],
    });
  });
});
