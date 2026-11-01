/** 智能体市场技能包：挂载后会写进本章生成提示词的专项约束 */
export interface SkillDef {
  key: string;
  name: string;
  desc: string;
  tag: string;
  instruction: string;
}

export const SKILLS: SkillDef[] = [
  {
    key: 'power_check',
    name: '仙侠力量体系校验器',
    desc: '升级条件、能力边界与代价的一致性检查',
    tag: '技能包',
    instruction:
      '力量体系校验：角色每次动用高阶能力或突破境界，必须满足已登记力量体系的升级条件，不得超过当前等级的能力边界；突破必须写出明确代价。本章没有升级或动用能力时忽略此条。',
  },
  {
    key: 'dialogue_calibrate',
    name: '对白风格校准器',
    desc: '按角色说话习惯逐句标注偏移与改写建议',
    tag: '技能包',
    instruction:
      '对白校准：每句对白都要符合说话人的句长、口头禅、称呼与语气习惯，不同角色不得使用同一种腔调；对白中不写解释性旁白，情绪通过动作与停顿体现。',
  },
  {
    key: 'foreshadow_remind',
    name: '伏笔回收提醒器',
    desc: '超期未收、回收方式缺失与临近提醒',
    tag: '技能包',
    instruction:
      '伏笔回收：本章若涉及临近回收期的伏笔，必须在正文中回应或明确写出延后原因；不得新增没有回收计划的新伏笔，已回收伏笔要留下可识别的兑现痕迹。',
  },
];

export const SKILL_KEYS = SKILLS.map((s) => s.key);

export function skillBlockFor(keys: string[]): string {
  const mounted = SKILLS.filter((s) => keys.includes(s.key));
  if (!mounted.length) return '';
  return `【专项技能约束】\n${mounted.map((s) => `- ${s.instruction}`).join('\n')}`;
}
