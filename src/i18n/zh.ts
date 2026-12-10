import type { MessageKey } from './index';

export const zh = {
	'settings.environment': '环境',
	'settings.environmentDesc': '选择要登录的 PicGo 服务器。除非在测试，否则保持默认即可。',
	'settings.environmentProduction': 'PicGo Cloud',
	'settings.environmentStaging': '测试环境（开发者）',
	'confirm.publishFiles': '将 {{n}} 个文件设为公开并发布',
	'error.network': '网络不可用，请检查网络后重试。',
	'error.unauthorized': '请重新登录。',
	'error.pagesUnavailable': '账号暂未开通页面功能。',
	'error.publishingUnavailable': '页面服务暂不可用，请稍后再试。',
	'error.pageLimit': '页面数已达上限（{{total}}/{{limit}}）。',
	'error.quotaExceeded': '存储空间或文件数已满。',
	'error.fileTooLarge': '文件超过套餐的单文件大小上限。',
	'error.unsupportedFileType': '不支持的文件类型。',
	'error.accountFrozen': '账号已冻结。',
	'error.noteTooLarge': '笔记太大。',
	'error.noteTooComplex': '笔记结构过于复杂。',
	'error.generic': '出错了：{{message}}',
} satisfies Record<MessageKey, string>;
