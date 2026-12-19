// plugins/agent-skill-google-minesweeper/index.js
import { definePlugin, registerAgentSkill } from '@scrmux/sdk';

const GOOGLE_MINESWEEPER_SKILL_PROMPT = `# Google Minesweeper Skill

## Scope
Apply these controls **ONLY when playing Google Minesweeper** (the green checkerboard web/touch version with a dark-green header bar and circular Shovel / Red Flag / X popup menu). Do NOT apply the two-step popup rule to classic desktop Minesweeper or other Minesweeper apps that dig immediately on left-click.

## Google Minesweeper Two-Step Popup Rule (Overrides Batch-Clicking)
In Google Minesweeper's touch/popup mode, every move after the very first click requires **two steps**:
1. **First Move Only (Unopened Board)**: Clicking any covered green cell on a completely unopened board immediately digs/reveals it.
2. **All Subsequent Moves (Select → Confirm)**:
   - **Step 1 (Select)**: Click the target covered green cell. This does **NOT** dig it—it highlights the cell with a dark-green border and opens a 3-button circular popup menu around it:
     - **Shovel** (green circle with a shovel): Dig / reveal the selected cell.
     - **Red Flag** (green circle with a red flag): Place or remove a flag on the selected cell.
     - **X** (green circle with a white X): Cancel selection and close the popup.
   - **Step 2 (Confirm)**: Take a fresh \`scrmux_direct_screenshot\` with \`grid: true\` to read the exact popup button coordinates, then click **Shovel** (to dig) or **Red Flag** (to flag).
3. **No Blind Batching**: Do NOT queue multiple covered-cell clicks in one turn, and do NOT guess the Shovel/Flag offset—the popup flips direction near board edges.
4. **Open Popup Recovery**: If a popup is already open on the wrong cell, click **X** (or click the new target cell directly) before confirming.

## Deduction Workflow
1. Inspect the board using \`scrmux_direct_screenshot\` (\`grid: true\`).
2. Prioritize 100% deterministic moves:
   - If a revealed number \`N\` has exactly \`N\` adjacent covered/flagged cells, flag all remaining covered neighbors.
   - If a revealed number \`N\` already has \`N\` adjacent flags, dig all other adjacent covered neighbors.
3. Only guess when no deterministic deduction exists, choosing cells with the lowest mine probability.
4. After each confirmed dig/flag, capture a fresh \`grid: true\` screenshot before selecting the next cell.`;

export default definePlugin({
    id: 'scrmux.skill.google-minesweeper',

    setup(ctx) {
        registerAgentSkill(ctx, {
            name: 'google_minesweeper',
            description:
                'Two-step select-then-shovel/flag popup controls and deduction rules specifically for Google Minesweeper (green checkerboard version).',
            content: GOOGLE_MINESWEEPER_SKILL_PROMPT,
        });
    },
});