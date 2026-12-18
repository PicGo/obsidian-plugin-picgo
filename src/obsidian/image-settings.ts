import type { App, SettingDefinitionItem } from 'obsidian';
import { t } from '../i18n';
import { imageOptions, safeFolder, OPTIONS_KEY, type ImageOptions } from '../images/options';
import type { ControlBinding } from './control-binding';
import { optionsOf } from './image-commands';

const TOGGLES = ['paste', 'drop', 'mixed', 'network', 'trash', 'clipper'] as const;
const FOLDERS = ['folder', 'temporary'] as const;
const DESCRIPTIONS = ['keep', 'default', 'none'] as const;
const LIMITS = { width: [0, 9999], delay: [100, 60000] } as const;
const DEFAULTS = imageOptions(undefined);

type Folder = (typeof FOLDERS)[number];
type Limited = keyof typeof LIMITS;

const folderError = (value: string) => (safeFolder(value.trim()) ? undefined : t('auto.invalid'));
const numberError = (key: Limited, value: number) =>
	Number.isInteger(value) && value >= LIMITS[key][0] && value <= LIMITS[key][1] ? undefined : t('auto.invalid');

/** Image handling on this device. Control keys are `image.<option>`; see `imageBindings`. */
export function imageDefinitions(): SettingDefinitionItem[] {
	const toggle = (key: (typeof TOGGLES)[number], desc?: string) => ({
		name: t(`auto.${key}`),
		...(desc ? { desc } : {}),
		control: { type: 'toggle' as const, key: `image.${key}` },
	});
	// Obsidian stores `defaultValue` (or 0) when the field is cleared; the defaults of `optionsOf` keep that meaningful.
	const number = (key: Limited) => ({
		name: t(`auto.${key}`),
		control: {
			type: 'number' as const,
			key: `image.${key}`,
			defaultValue: DEFAULTS[key],
			min: LIMITS[key][0],
			max: LIMITS[key][1],
			step: 1,
			validate: (value: number) => numberError(key, value),
		},
	});
	const folder = (key: Folder) => ({
		name: t(`auto.${key}`),
		control: { type: 'text' as const, key: `image.${key}`, validate: folderError },
	});
	return [
		{
			type: 'group',
			heading: t('auto.heading'),
			items: [
				// A group has no description of its own; this row carries it.
				{ name: '', searchable: false, render: (setting) => void setting.setDesc(t('auto.notice')) },
				toggle('paste'),
				toggle('drop'),
				toggle('mixed', t('auto.mixedDesc')),
				toggle('network', t('auto.networkDesc')),
				toggle('trash', t('auto.trashDesc')),
				{
					name: t('auto.description'),
					control: {
						type: 'dropdown',
						key: 'image.description',
						options: Object.fromEntries(DESCRIPTIONS.map((key) => [key, t(`auto.${key}`)])),
					},
				},
				toggle('clipper', t('auto.clipNotice')),
				folder('folder'),
				number('delay'),
				folder('temporary'),
				{ name: t('auto.exclude'), control: { type: 'text', key: 'image.exclude' } },
				number('width'),
			],
		},
	];
}

/**
 * The image options, kept in device local storage. A value that fails the checks of the old settings tab is not
 * stored. A new clipping folder turns the clipping watcher off, so it never starts on a folder by surprise.
 */
export function imageBindings(app: App): Record<string, ControlBinding> {
	const bind = <K extends keyof ImageOptions>(key: K, accept: (value: unknown) => ImageOptions[K] | undefined): ControlBinding => ({
		get: () => optionsOf(app)[key],
		set: (value) => {
			const accepted = accept(value);
			if (accepted === undefined) return false;
			const options = optionsOf(app);
			const reset = key === 'folder' && accepted !== options.folder && options.clipper;
			options[key] = accepted;
			if (reset) options.clipper = false;
			app.saveLocalStorage(OPTIONS_KEY, options);
			return reset;
		},
	});
	const text = (value: unknown) => (typeof value === 'string' ? value.trim() : undefined);
	return {
		...Object.fromEntries(TOGGLES.map((key) => [`image.${key}`, bind(key, (v) => (typeof v === 'boolean' ? v : undefined))])),
		...Object.fromEntries(
			FOLDERS.map((key) => [`image.${key}`, bind(key, (v) => (typeof v === 'string' && !folderError(v) ? v.trim() : undefined))]),
		),
		...Object.fromEntries(
			(Object.keys(LIMITS) as Limited[]).map((key) => [
				`image.${key}`,
				bind(key, (v) => (typeof v === 'number' && !numberError(key, v) ? v : undefined)),
			]),
		),
		'image.description': bind('description', (v) => DESCRIPTIONS.find((key) => key === v)),
		'image.exclude': bind('exclude', text),
	};
}
