import { describe, expect, it, vi } from 'vitest';
import { applyToText, mapOffset } from '../src/images/edits';
import { imageRefs, imageLink, replaceImages } from '../src/images/references';
import { imageSource, publicAddress, imageExtension } from '../src/images/network';
import { processImages } from '../src/images/batch';

it('only actual image ranges', () => {
	const text = [
		'---',
		'x: ![[yaml.png]]',
		'---',
		'# `![[code.png]]`',
		'> - ~~~',
		'>   ![[q.png]]',
		'>   ~~~',
		'',
		'%% ![[no.png]] %%',
		'<!-- ![x](bad.png) -->',
		'\\![[escaped.png]] ![[a.png|200]]',
	].join('\n');
	const refs = imageRefs(text);
	expect(refs.map((r) => r.target)).toEqual(['a.png']);
	expect(text.slice(refs[0]!.start, refs[0]!.end)).toBe('![[a.png|200]]');
	expect(imageLink(refs[0]!, 'https://e.com/img.png', {})).toBe('![a.png|200](https://e.com/img.png)');
});
it('retains shared definitions and surrounding text exactly', () => {
	const text = 'x ![图][pic] [link][pic]\r\n\r\n[pic]: <sub/a b.png> "title"';
	const refs = imageRefs(text);
	expect(refs[0]?.target).toBe('sub/a b.png');
	expect(replaceImages(text, text, refs, new Map([['sub/a b.png', 'https://e.com/a.png']]), {})).toBe(
		text.replace('![图][pic]', '![图](https://e.com/a.png "title")'),
	);
});
it('snapshot mismatch leaves text untouched', () => {
	expect(replaceImages('![[x.png]]', 'edited', [], new Map(), {})).toBe('edited');
});
it('keeps failures, transfers repeated images just once', async () => {
	const put = vi.fn(async (target: string) => {
		if (target === 'b.png') throw new Error();
		return 'https://example.org/x.png';
	});
	const result = await processImages('![[a.png]] ![[b.png]] ![[a.png]]', {}, () => true, put);
	expect(result.text).toBe('![a.png](https://example.org/x.png) ![[b.png]] ![a.png](https://example.org/x.png)');
	expect(result.failed).toBe(1);
	expect(put).toHaveBeenCalledTimes(2);
});
it('excludes commented definitions and unclosed private regions', () => {
	expect(imageRefs('![a][r]\n\n%%\n\n[r]: private.png\n\n%%\n\n%%\n![[also.png]]')).toEqual([]);
});
it('formats file names and sizes without breaking Markdown', () => {
	const ref = imageRefs('![image.png](old.png)')[0]!;
	expect(imageLink(ref, 'https://e.com/a(b).png', { description: 'default', width: 300 })).toBe(
		'![|300](https://e.com/a%28b%29.png)',
	);
});
it('reject unsafe remote images', () => {
	for (const url of [
		'http://e.com/x',
		'https://bad.example/a',
		'https://x.bad.example/a',
		'https://127.1/a',
		'https://user@e.com/a',
		'https://host.local/x',
		'https://169.254.169.254/x',
		'https://[::1]/',
	])
		expect(imageSource(url, ['bad.example'])).toBeNull();
	expect(imageSource('https://notbad.example/x', ['bad.example'])?.hostname).toBe('notbad.example');
	for (const ip of ['127.0.0.1', '192.168.1.1', '::ffff:127.0.0.1', 'fc00::3', '0.0.0.0', '169.254.22.1'])
		expect(publicAddress(ip)).toBe(false);
	expect(publicAddress('1.1.1.1')).toBe(true);
});
it('validates downloaded image bytes, not just response MIME', () => {
	expect(imageExtension('image/png', new TextEncoder().encode('<html>'))).toBeNull();
	expect(imageExtension('image/png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))).toBe('png');
});
it('literal percent signs in code cannot expose a private image', () => {
	expect(imageRefs('`%%`\n\n%%\n![[secret.png]]\n%%')).toEqual([]);
});
it('does not mistake a masked fence inside a comment for real code', () => {
	expect(imageRefs('%%\n```\n%%\n\n![[public.png]]').map((r) => r.target)).toEqual(['public.png']);
});

describe('edits keep the cursor where the user is', () => {
	const edits = [
		{ start: 10, end: 20, text: 'abc' },
		{ start: 30, end: 30, text: 'xy' },
	];
	it.each([
		[0, 0],
		[10, 10],
		[15, 13],
		[20, 13],
		[25, 18],
		[30, 23],
		[31, 26],
	])('%i → %i', (offset, mapped) => {
		expect(mapOffset(offset, edits)).toBe(mapped);
	});
	it('applies edits to text', () => {
		expect(applyToText('0123456789', [{ start: 2, end: 4, text: 'X' }, { start: 8, end: 8, text: '!' }])).toBe('01X4567!89');
	});
});
