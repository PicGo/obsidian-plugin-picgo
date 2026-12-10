import { en } from './en';
import { zh } from './zh';

export type MessageKey = keyof typeof en;

let messages: Record<MessageKey, string> = en;

/** Uses Chinese when the language starts with `zh`, English otherwise. */
export function setLocale(language: string): void {
	messages = language.toLowerCase().startsWith('zh') ? zh : en;
}

/** Looks up a message and fills `{{name}}` placeholders. Unknown placeholders stay as they are. */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
	const template = messages[key];
	if (!vars) return template;
	return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
	);
}
