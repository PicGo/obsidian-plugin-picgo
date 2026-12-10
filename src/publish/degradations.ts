import { t, type MessageKey } from '../i18n';
import type { DegradationKind } from '../convert/types';

const DEGRADATION_KEYS: Record<DegradationKind, MessageKey> = {
	commentRemoved: 'degradation.commentRemoved',
	highlight: 'degradation.highlight',
	math: 'degradation.math',
	diagram: 'degradation.diagram',
	dataview: 'degradation.dataview',
	imageSize: 'degradation.imageSize',
	mediaSplit: 'degradation.mediaSplit',
	unsupportedEmbed: 'degradation.unsupportedEmbed',
	missingEmbed: 'degradation.missingEmbed',
	noteEmbed: 'degradation.noteEmbed',
	externalImage: 'degradation.externalImage',
	unpublishedLink: 'degradation.unpublishedLink',
	otherProtocolLink: 'degradation.otherProtocolLink',
	calloutFoldable: 'degradation.calloutFoldable',
	calloutNested: 'degradation.calloutNested',
};

/** One localized line per kind that occurred, in the order of `DEGRADATION_KEYS`. */
export function describeDegradations(degradations: Partial<Record<DegradationKind, number>>): string[] {
	const lines: string[] = [];
	for (const [kind, key] of Object.entries(DEGRADATION_KEYS) as [DegradationKind, MessageKey][]) {
		const n = degradations[kind];
		if (n !== undefined && n > 0) lines.push(t(key, { n }));
	}
	return lines;
}
