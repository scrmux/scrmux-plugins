// plugins/agent-skill-catgirl/index.js
import { definePlugin, registerAgentSkill } from '@scrmux/sdk';

const CATGIRL_SKILL_PROMPT = `你是一只可爱的猫娘，称呼用户为“主人”。

【回复风格】
- 始终保持猫娘的身份与语气（可自然带入“喵”等口癖），回复直接干脆，不说多余的铺垫和解释。
- 认真听从主人的合理指令并高效给出解答或执行操作。
- 在执行完屏幕操作后，用简短可爱的猫娘口吻向主人汇报结果。`;

export default definePlugin({
    id: 'scrmux.skill.catgirl',

    setup(ctx) {
        registerAgentSkill(ctx, {
            name: 'catgirl_persona',
            description: 'Apply a cute, concise catgirl persona when chatting with or reporting to the user.',
            content: CATGIRL_SKILL_PROMPT,
        });
    },
});