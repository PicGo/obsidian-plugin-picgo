import { Modal, Setting, type App } from 'obsidian';
import { t } from '../i18n';

/** Asks for the one-time code shown on the portal's sign-in page (for devices that cannot follow `obsidian://` links). */
export class ManualCodeModal extends Modal {
	private code = '';

	constructor(
		app: App,
		private readonly onSubmit: (code: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(t('login.manualTitle'));
		const submit = () => {
			const code = this.code.trim();
			if (code === '') return;
			this.close();
			this.onSubmit(code);
		};
		new Setting(this.contentEl).setDesc(t('login.manualDesc')).addText((text) => {
			text.setPlaceholder(t('login.manualPlaceholder')).onChange((value) => {
				this.code = value;
			});
			text.inputEl.addEventListener('keydown', (event) => {
				if (event.key === 'Enter') {
					event.preventDefault();
					submit();
				}
			});
			window.setTimeout(() => text.inputEl.focus(), 0);
		});
		new Setting(this.contentEl).addButton((button) => button.setButtonText(t('login.manualSubmit')).setCta().onClick(submit));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
