export type DegradationKind =
	| 'commentRemoved' | 'highlight' | 'math' | 'diagram' | 'dataview'
	| 'imageSize' | 'mediaSplit' | 'unsupportedEmbed' | 'missingEmbed' | 'noteEmbed' | 'externalImage'
	| 'unpublishedLink' | 'otherProtocolLink' | 'calloutFoldable' | 'calloutNested';

export type AssetKind = 'image' | 'video' | 'audio';

/** `path` is the decoded synthetic path used inside the page Markdown. */
export interface AssetRef {
	path: string;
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
}

export interface ConvertResult {
	markdown: string;
	title: string;
	assets: AssetRef[];
	degradations: Partial<Record<DegradationKind, number>>;
}
