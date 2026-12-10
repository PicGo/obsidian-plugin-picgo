import {
	Stash,
	convertBlockMath,
	convertInlineMath,
	protectInlineCode,
	removeBlockIds,
	removeComments,
	unwrapHighlights,
	type StepContext,
	type TextStep,
} from './cleanup';
import { pageFrontmatter, pageTitle, stripFrontmatter } from './frontmatter';
import { splitSegments } from './segments';
import type { ConvertInput, ConvertResult, DegradationKind } from './types';

/**
 * Steps every text segment goes through, in order. Inline code is already hidden behind placeholders
 * when they run, so they never see code spans. Fenced code blocks skip them entirely.
 * Later tasks insert steps here (embeds after comment removal, callouts and links after math).
 */
const TEXT_STEPS: TextStep[] = [removeComments, convertBlockMath, convertInlineMath, unwrapHighlights, removeBlockIds];

const SPECIAL_FENCES: Record<string, DegradationKind> = {
	mermaid: 'diagram',
	dataview: 'dataview',
	dataviewjs: 'dataview',
};

function convertTextSegment(text: string, count: StepContext['count']): string {
	const stash = Stash.forText(text);
	// Without a free placeholder character nothing can be hidden safely; never let the segment through unprocessed.
	if (!stash) throw new Error('Cannot convert this note: too many private-use characters');
	const ctx: StepContext = { count, stash: (value) => stash.put(value) };
	let current = protectInlineCode(text, stash);
	for (const step of TEXT_STEPS) current = step(current, ctx);
	return stash.restore(current);
}

export function convertNote(input: ConvertInput): ConvertResult {
	const degradations: Partial<Record<DegradationKind, number>> = {};
	const count = (kind: DegradationKind) => {
		degradations[kind] = (degradations[kind] ?? 0) + 1;
	};

	const text = input.text.replace(/\r\n?/g, '\n');
	const lines: string[] = [];
	for (const segment of splitSegments(stripFrontmatter(text))) {
		if (segment.type === 'fence') {
			const kind = SPECIAL_FENCES[(segment.info.split(/\s/)[0] ?? '').toLowerCase()];
			if (kind) count(kind);
			lines.push(...segment.lines);
		} else {
			lines.push(...convertTextSegment(segment.lines.join('\n'), count).split('\n'));
		}
	}

	return {
		markdown: pageFrontmatter(input.properties) + lines.join('\n'),
		title: pageTitle(input.properties, input.fileBasename),
		assets: [],
		degradations,
	};
}
