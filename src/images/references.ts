import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes, Definition } from 'mdast';

export interface ImageRef {
	start: number;
	end: number;
	target: string;
	alt: string;
	title?: string | null;
}
export interface ImageFormat {
	description?: 'keep' | 'default' | 'none';
	width?: number;
}

// Keep Markdown offsets stable (including CRLF). Never interpret a definition hidden in a comment.
function mask(source: string): string {
	const blank = (s:string) => s.replace(/[^\r\n]/g,' ');
	const front = /^\uFEFF?---[ \t]*\r?\n/.exec(source);
	if (front) {
		const close = /^(?:---|\.\.\.)[ \t]*\r?$/gm;
		close.lastIndex = front[0].length;
		if (!close.test(source)) return '';
		source = blank(source.slice(0,close.lastIndex)) + source.slice(close.lastIndex);
	}
	return source.replace(/%%[\s\S]*?(?:%%|$)|<!--[\s\S]*?(?:-->|$)/g,blank);
}

function decodePath(path: string) {
	if (/^[a-z][\w+.-]*:/i.test(path)) return path;
	try { return decodeURIComponent(path); } catch { return path; }
}

export function imageRefs(source: string): ImageRef[] {
	const text = mask(source);
	const nodes: Nodes[] = [];
	const defs = new Map<string,Definition>();
	function visit(node: Nodes) {
		if (node.type === 'definition' && !defs.has(node.identifier)) defs.set(node.identifier,node);
		if ('children' in node) node.children.forEach(visit);
		else nodes.push(node);
	}
	visit(fromMarkdown(text));
	const refs: ImageRef[] = [];
	for (const node of nodes) {
		const start = node.position?.start.offset;
		const end = node.position?.end.offset;
		if (start === undefined || end === undefined) continue;
		const raw = text.slice(start,end);
		if (node.type === 'text') {
			for (const m of raw.matchAll(/!\[\[([^\][\r\n]+)\]\]/g)) {
				const index = start + m.index;
				if (source[index-1] === '\\' || source.slice(index,index+m[0].length) !== m[0]) continue;
				const [file,alias] = m[1]!.replace(/\\\|/g,'|').split('|');
				const target = file!.trim();
				const base = target.split('/').pop() ?? '';
				const alt = alias && /^\d+(?:x\d+)?$/.test(alias) ? `${base}|${alias}` : alias ?? base;
				if (target) refs.push({start:index,end:index+m[0].length,target,alt});
			}
		} else if (node.type === 'image' || node.type === 'imageReference') {
			const dest = node.type === 'image' ? node : defs.get(node.identifier);
			if (!dest || source.slice(start,end) !== raw) continue;
			refs.push({start,end,target:decodePath(dest.url),alt:node.alt ?? '',title:dest.title});
		}
	}
	return refs;
}

export function imageLink(ref:Pick<ImageRef,'alt'|'title'>, url:string, format:ImageFormat) {
	const size = /\|\d+(?:x\d+)?$/.exec(ref.alt)?.[0] ?? '';
	let label = ref.alt.slice(0,ref.alt.length-size.length);
	if (format.description === 'none' || (format.description === 'default' && label === 'image.png')) label = '';
	const alt = label.replace(/[\\[\]]/g,'\\$&') + (size || (format.width ? `|${format.width}` : ''));
	const title = ref.title ? ` "${ref.title.replace(/[\\"]/g,'\\$&')}"` : '';
	const href = url.replace(/[()<>\s]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
	return `![${alt}](${href}${title})`;
}

export function replaceImages(source:string,current:string,refs:ImageRef[],urls:Map<string,string>,format:ImageFormat) {
	if (current !== source) return current;
	let result = '', offset = 0;
	for (const ref of refs) {
		const url = urls.get(ref.target);
		if (!url) continue;
		result += source.slice(offset,ref.start) + imageLink(ref,url,format);
		offset = ref.end;
	}
	return result + source.slice(offset);
}
