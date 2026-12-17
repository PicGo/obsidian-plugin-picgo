export type DegradationKind =
	| 'commentRemoved' | 'highlight' | 'math' | 'diagram' | 'dataview'
	| 'imageSize' | 'mediaSplit' | 'unsupportedEmbed' | 'missingEmbed' | 'noteEmbed'
	| 'unpublishedLink' | 'headingLink' | 'otherProtocolLink' | 'calloutFoldable' | 'calloutNested';

export type AssetKind = 'image' | 'video' | 'audio';

export interface AssetRef {
	placeholder: string;
	vaultPath: string;
	fileName: string;
	kind: AssetKind;
}

/** `extension` is lower case, without the dot. */
export interface ResolvedFile {
	vaultPath: string;
	name: string;
	extension: string;
}

export interface ResolvedNote {
	vaultPath: string;
	publishedUrl: string | null;
}

export interface LinkResolver {
	/** Mirrors `metadataCache.getFirstLinkpathDest`. */
	file(linkpath: string): ResolvedFile | null;
	/** For links whose target is a `.md` note; `publishedUrl` comes from its `picgo-url`. */
	note(linkpath: string): ResolvedNote | null;
}

export interface ConvertInput {
	text: string;
	fileBasename: string;
	properties: Record<string, unknown>;
	resolver: LinkResolver;
	/** A fresh 16-digit lowercase hexadecimal token for this conversion. */
	nonce: string;
	/**
	 * When given, the page gets what the note leaves implicit: a `lang` when the note has none (inferred from the
	 * text, then from `obsidianLanguage`) and a level-one heading with the title when the note does not start with
	 * one. Without it the note is converted as it is.
	 */
	pageDefaults?: { obsidianLanguage?: string };
}

export interface ConvertResult {
	markdown: string;
	title: string;
	assets: AssetRef[];
	degradations: Partial<Record<DegradationKind, number>>;
	/** Linked notes that are not published and became plain text: unique, in order of appearance. */
	unpublishedNotes: string[];
}
