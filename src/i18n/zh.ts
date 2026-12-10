import type { MessageKey } from './index';

export const zh = {
	'settings.environment': '环境',
	'settings.environmentDesc': '选择要登录的 PicGo 服务器。除非在测试，否则保持默认即可。',
	'settings.environmentProduction': 'PicGo Cloud',
	'settings.environmentStaging': '测试环境（开发者）',
	'confirm.publishFiles': '将 {{n}} 个文件设为公开并发布',
} satisfies Record<MessageKey, string>;
