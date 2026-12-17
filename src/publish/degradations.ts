import { t, type MessageKey } from '../i18n';
import type { DegradationKind } from '../convert/types';

/**
 * What the publish confirmation says about each kind, in this order. Removed comments are left out on purpose:
 * keeping `%%…%%` and `<!--…-->` private is the expected behaviour, not a difference worth a warning.
 */
const DEGRADATION_KEYS: Partial<Record<DegradationKind, MessageKey>> = {
	unpublishedLink: 'degradation.unpublishedLink',
	headingLink: 'degradation.headingLink',
	highlight: 'degradation.highlight',
	math: 'degradation.math',
	diagram: 'degradation.diagram',
	dataview: 'degradation.dataview',
	imageSize: 'degradation.imageSize',
	mediaSplit: 'degradation.mediaSplit',
	unsupportedEmbed: 'degradation.unsupportedEmbed',
	missingEmbed: 'degradation.missingEmbed',
	noteEmbed: 'degradation.noteEmbed',
	otherProtocolLink: 'degradation.otherProtocolLink',
	calloutFoldable: 'degradation.calloutFoldable',
	calloutNested: 'degradation.calloutNested',
};

/** Notes shown by name before the rest is only counted. */
export const MAX_LISTED_NOTES = 5;

/** `[[A]], [[B]]`, cut after `MAX_LISTED_NOTES` names with the number left out. */
export function listNotes(names: string[]): string {
	const shown = names
		.slice(0, MAX_LISTED_NOTES)
		.map((name) => `[[${name}]]`)
		.join(t('degradation.noteSeparator'));
	if (names.length <= MAX_LISTED_NOTES) return shown;
	return t('degradation.moreNotes', { notes: shown, more: names.length - MAX_LISTED_NOTES, total: names.length });
}

/** One localized line per kind that occurred, in the order of `DEGRADATION_KEYS`. */
export function describeDegradations(
	degradations: Partial<Record<DegradationKind, number>>,
	unpublishedNotes: string[] = [],
): string[] {
	const lines: string[] = [];
	for (const [kind, key] of Object.entries(DEGRADATION_KEYS) as [DegradationKind, MessageKey][]) {
		const n = degradations[kind];
		if (n === undefined || n <= 0) continue;
		lines.push(kind === 'unpublishedLink' ? t(key, { notes: listNotes(unpublishedNotes) }) : t(key, { n }));
	}
	return lines;
}
