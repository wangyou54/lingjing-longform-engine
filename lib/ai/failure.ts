/** 上游失败的统一分类：给用户看得懂的中文说明，并判断「换模型」是否有意义 */
export type FailureKind =
  | 'auth'
  | 'balance'
  | 'rate_limit'
  | 'unavailable'
  | 'timeout'
  | 'network'
  | 'config'
  | 'not_found'
  | 'bad_response'
  | 'aborted'
  | 'unknown';

export interface FailureInfo {
  kind: FailureKind;
  /** 短标签，用于失败提示标题 */
  label: string;
  /** 建议下一步做什么 */
  hint: string;
  /** 换一个模型是否可能绕过（不代表自动切换） */
  canSwitchModel: boolean;
  /** 原模型直接重试是否有意义 */
  canRetry: boolean;
}

const TABLE: Record<string, FailureInfo> = {
  AUTH_ERROR: {
    kind: 'auth',
    label: '鉴权失败',
    hint: '该模型的 API Key 无效或没有权限，请更换模型，或联系管理员检查密钥。',
    canSwitchModel: true,
    canRetry: false,
  },
  INSUFFICIENT: {
    kind: 'balance',
    label: '余额或额度不足',
    hint: '供应商账户余额 / 配额不足，请充值，或换用其他供应商的模型。',
    canSwitchModel: true,
    canRetry: false,
  },
  RATE_LIMIT: {
    kind: 'rate_limit',
    label: '上游限流',
    hint: '短时间内请求过多，可稍后重试，或换一个模型继续。',
    canSwitchModel: true,
    canRetry: true,
  },
  PROVIDER_UNAVAILABLE: {
    kind: 'unavailable',
    label: '上游暂不可用',
    hint: '供应商返回 502/503 等服务异常，可换一个模型继续，稍后再切回。',
    canSwitchModel: true,
    canRetry: true,
  },
  TIMEOUT: {
    kind: 'timeout',
    label: '响应超时',
    hint: '上游长时间没有响应，可重试，或换一个更稳定的模型。',
    canSwitchModel: true,
    canRetry: true,
  },
  NETWORK: {
    kind: 'network',
    label: '网络连接失败',
    hint: '无法连接到模型服务，请检查网络后重试，或换一个模型。',
    canSwitchModel: true,
    canRetry: true,
  },
  NOT_FOUND: {
    kind: 'not_found',
    label: '接口或模型不存在',
    hint: 'API Base 或模型 ID 可能配置错误，请更换模型，或联系管理员修正配置。',
    canSwitchModel: true,
    canRetry: false,
  },
  NO_KEY: {
    kind: 'config',
    label: '未配置密钥',
    hint: '该模型还没有配置 API Key，请更换模型，或联系管理员补充配置。',
    canSwitchModel: true,
    canRetry: false,
  },
  NO_BASE: {
    kind: 'config',
    label: '未配置服务地址',
    hint: '该模型缺少 API Base，请更换模型，或联系管理员补充配置。',
    canSwitchModel: true,
    canRetry: false,
  },
  KEY_DECRYPT_FAILED: {
    kind: 'config',
    label: '密钥读取失败',
    hint: '密钥无法解密，请更换模型，或联系管理员重新保存密钥。',
    canSwitchModel: true,
    canRetry: false,
  },
  KEY_NOT_ENCRYPTED: {
    kind: 'config',
    label: '密钥未加密',
    hint: '密钥格式不符合安全要求，请联系管理员重新保存。',
    canSwitchModel: true,
    canRetry: false,
  },
  BAD_RESPONSE: {
    kind: 'bad_response',
    label: '返回内容异常',
    hint: '上游返回了无法解析的内容，可换一个模型重试。',
    canSwitchModel: true,
    canRetry: true,
  },
  EMPTY_RESPONSE: {
    kind: 'bad_response',
    label: '返回内容为空',
    hint: '上游没有返回有效正文，可重试，或换一个模型。',
    canSwitchModel: true,
    canRetry: true,
  },
  INVALID_OUTPUT: {
    kind: 'bad_response',
    label: '生成结果不符合要求',
    hint: '可重试一次，若仍失败请换一个模型。',
    canSwitchModel: true,
    canRetry: true,
  },
  ABORTED: {
    kind: 'aborted',
    label: '已中断',
    hint: '本次生成已中断，进行中的调用已退款。',
    canSwitchModel: false,
    canRetry: true,
  },
};

const UNKNOWN: FailureInfo = {
  kind: 'unknown',
  label: '调用失败',
  hint: '可先重试一次；如果持续失败，请换一个模型。',
  canSwitchModel: true,
  canRetry: true,
};

/** 根据错误码得到中文分类；未知错误也给出可操作建议 */
export function describeFailure(code?: string | null): FailureInfo {
  if (!code) return UNKNOWN;
  return TABLE[code] ?? UNKNOWN;
}

/** 流式接口错误事件的统一附加字段，前端可直接读取 */
export function failurePayload(code?: string | null) {
  const info = describeFailure(code);
  return { errorKind: info.kind, canSwitchModel: info.canSwitchModel, canRetry: info.canRetry };
}
