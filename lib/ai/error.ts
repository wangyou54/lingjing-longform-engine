/** 模型调用统一错误类型，带机器可读 code 便于上层判断是否重试 */
export class AIError extends Error {
  code: string;
  constructor(message: string, code = 'AI_ERROR') {
    super(message);
    this.code = code;
  }
}
