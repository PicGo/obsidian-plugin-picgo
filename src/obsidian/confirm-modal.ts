import { Modal, Setting, type App } from 'obsidian';
import { t } from '../i18n';
import type { PublishSummary, PublishUi } from '../publish/flow';
import { describeDegradations } from '../publish/degradations';
import type { MessageKey } from '../i18n';
import type { ProgressNotice } from './notices';

interface Choice<T> {
	label: string;
	value: T;
	cta?: boolean;
}

interface Question<T> {
	title: string;
	/** Fills the body of the dialog. */
	render(el: HTMLElement): void;
	/**
	 * Buttons from left to right. Obsidian sets no order, so like most desktop dialogs the main action (`cta`)
	 * comes last, on the right, and Cancel first.
	 */
	choices: Choice<T>[];
	/** The answer when the dialog is closed without pressing a button. */
	dismissed: T;
}

class QuestionModal<T> extends Modal {
	private answered = false;

	constructor(
		app: App,
		private readonly question: Question<T>,
		private readonly settle: (value: T) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.question.title);
		this.question.render(this.contentEl);
		const buttons = new Setting(this.contentEl);
		for (const choice of this.question.choices) {
			buttons.addButton((button) => {
				button.setButtonText(choice.label);
				if (choice.cta) button.setCta();
				button.onClick(() => {
					this.answer(choice.value);
					this.close();
				});
			});
		}
	}

	onClose(): void {
		this.answer(this.question.dismissed);
		this.contentEl.empty();
	}

	private answer(value: T): void {
		if (this.answered) return;
		this.answered = true;
		this.settle(value);
	}
}

export function ask<T>(app: App, question: Question<T>): Promise<T> {
	return new Promise((resolve) => new QuestionModal(app, question, resolve).open());
}

function paragraph(el: HTMLElement, text: string): void {
	el.createEl('p', { text });
}

function list(el: HTMLElement, items: string[]): void {
	const ul = el.createEl('ul');
	for (const item of items) ul.createEl('li', { text: item });
}

/** Asks before taking a page offline. */
export function confirmWithdraw(app: App): Promise<boolean> {
	return ask(app, {
		title: t('withdraw.title'),
		render: (el) => paragraph(el, t('withdraw.message')),
		choices: [
			{ label: t('confirm.cancel'), value: false },
			{ label: t('withdraw.confirm'), value: true },
		],
		dismissed: false,
	});
}

/** `PublishUi` as dialogs; the progress line goes to a single notice that is hidden while a dialog is open. */
export class ModalPublishUi implements PublishUi {
	constructor(
		private readonly app: App,
		private readonly progressNotice: ProgressNotice,
	) {}

	progress(key: MessageKey, vars?: Record<string, string | number>): void {
		this.progressNotice.update(key, vars);
	}

	confirmPublish(summary: PublishSummary): Promise<boolean> {
		this.progressNotice.hide();
		const { uploads } = summary;
		// Empty when nothing but private comments changed: then the whole section is left out.
		const degradations = describeDegradations(summary.degradations, summary.unpublishedNotes);
		return ask(this.app, {
			title: t('confirm.title', { title: summary.title }),
			render: (el) => {
				paragraph(el, `${t('confirm.link')}: ${summary.url ?? t('confirm.linkAfterPublish')}`);
				if (summary.routeLabel) paragraph(el, summary.routeLabel);
				if (uploads.length > 0) {
					el.createEl('h4', { text: t('confirm.uploadsHeading') });
					list(el, uploads.map((file) => file.vaultPath));
					paragraph(el, t('confirm.uploadsNote'));
				}
				if (degradations.length > 0) {
					el.createEl('h4', { text: t('confirm.degradationsHeading') });
					list(el, degradations);
				}
			},
			choices: [
				{ label: t('confirm.cancel'), value: false },
				{ label: uploads.length > 0 ? t('confirm.uploadAndPublish', { n: uploads.length }) : t('confirm.publish'), value: true, cta: true },
			],
			dismissed: false,
		});
	}

	confirmOverwrite(): Promise<boolean> {
		this.progressNotice.hide();
		return ask(this.app, {
			title: t('confirm.overwriteTitle'),
			render: (el) => paragraph(el, t('confirm.overwrite')),
			choices: [
				{ label: t('confirm.cancel'), value: false },
				{ label: t('confirm.overwriteButton'), value: true },
			],
			dismissed: false,
		});
	}

	chooseDuplicate(otherPath: string): Promise<'new' | 'update' | 'cancel'> {
		this.progressNotice.hide();
		return ask<'new' | 'update' | 'cancel'>(this.app, {
			title: t('confirm.duplicateTitle'),
			render: (el) => paragraph(el, t('confirm.duplicate', { path: otherPath })),
			choices: [
				{ label: t('confirm.cancel'), value: 'cancel' },
				{ label: t('confirm.duplicateUpdate'), value: 'update' },
				{ label: t('confirm.publishNew'), value: 'new', cta: true },
			],
			dismissed: 'cancel',
		});
	}

	confirmRecreate(): Promise<boolean> {
		this.progressNotice.hide();
		return ask(this.app, {
			title: t('confirm.recreateTitle'),
			render: (el) => paragraph(el, t('confirm.recreate')),
			choices: [
				{ label: t('confirm.cancel'), value: false },
				{ label: t('confirm.publishNew'), value: true, cta: true },
			],
			dismissed: false,
		});
	}
}
