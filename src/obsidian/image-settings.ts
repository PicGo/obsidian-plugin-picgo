import { Setting, type App } from 'obsidian';
import { t } from '../i18n';
import { safeFolder, OPTIONS_KEY } from '../images/options';
import { optionsOf } from './image-commands';
import { showNotice } from './notices';

export function imageSettings(el: HTMLElement, app: App) {
	const options = optionsOf(app);
	const save = () => app.saveLocalStorage(OPTIONS_KEY, options);
	new Setting(el).setName(t('auto.heading')).setHeading().setDesc(t('auto.notice'));
	const descriptions = { mixed: 'auto.mixedDesc', network: 'auto.networkDesc', trash: 'auto.trashDesc' } as const;
	for (const key of ['paste', 'drop', 'mixed', 'network', 'trash'] as const) {
		const setting = new Setting(el).setName(t(`auto.${key}`));
		if (key in descriptions) setting.setDesc(t(descriptions[key as keyof typeof descriptions]));
		setting.addToggle((toggle) =>
			toggle.setValue(options[key]).onChange((value) => {
				options[key] = value;
				save();
			}),
		);
	}
	new Setting(el).setName(t('auto.description')).addDropdown((dropdown) => {
		for (const key of ['keep', 'default', 'none'] as const) dropdown.addOption(key, t(`auto.${key}`));
		dropdown.setValue(options.description ?? 'keep').onChange((value) => {
			if (value === 'keep' || value === 'default' || value === 'none') {
				options.description = value;
				save();
			}
		});
	});
	const clip = new Setting(el).setName(t('auto.clipper')).setDesc(t('auto.clipNotice'));
	let reset = () => {};
	clip.addToggle((toggle) => {
		toggle.setValue(options.clipper).onChange((value) => {
			options.clipper = value;
			save();
		});
		reset = () => {
			options.clipper = false;
			toggle.setValue(false);
		};
	});
	for (const key of ['folder', 'delay', 'temporary', 'exclude', 'width'] as const) {
		new Setting(el).setName(t(`auto.${key}`)).addText((text) => {
			text.setValue(String(options[key]));
			text.inputEl.onchange = () => {
				const raw = text.getValue().trim();
				const n = Number(raw);
				if (key === 'width' || key === 'delay') {
					if (!Number.isInteger(n) || (key === 'width' ? n < 0 || n > 9999 : n < 100 || n > 60000)) {
						text.setValue(String(options[key]));
						showNotice(t('auto.invalid'));
						return;
					}
					options[key] = n;
				} else {
					if (key !== 'exclude' && !safeFolder(raw)) {
						text.setValue(options[key]);
						showNotice(t('auto.invalid'));
						return;
					}
					if (key === 'folder' && raw !== options.folder) reset();
					options[key] = raw;
				}
				save();
			};
		});
	}
}
