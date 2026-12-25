// /skill-doctor answers for the Mac check tests (#260), in the shape of a real answer read on the
// Mac (2.1.358): a title line, an indented lowercase header row, indented rows whose context is
// "-", "~N" or "< 20" and whose source can hold one space, then the explanation lines and the
// closing counts. Same spacing and columns; the skill names are made up.

const TITLE = ["Skills loaded this session", ""];
const HEADER =
  "  skill                                    source          context  7d tokens   uses  last used";
const TAIL = [
  "",
  "  context = this skill's one-line listing in the system prompt, included every turn",
  "  (dash = not in the current listing, costs nothing; full SKILL.md loads only when it runs)",
  "  7d tokens = tokens attributed to the skill over the last 7 days of sessions on this machine",
  "",
];
const USED = [
  "  delta-skill                              userSettings          -          -     3×  136 days",
  "  epsilon-skill                            userSettings       ~120          -    10×  91 days",
  "  zeta-pack:zeta-skill                     alpha-plugin        ~70          -    25×  7 days",
  "  eta-skill                                userSettings       < 20       7.7m   684×  3 days",
];

/** No point: every row is used, or not in the listing ("-"). */
export const SKILL_CLEAN = [
  ...TITLE,
  HEADER,
  "  alpha-skill                              userSettings          -          -     0×  never",
  ...USED,
  ...TAIL,
  "1 skill loaded but never used. Each one adds to the system prompt every turn. Disable in /skills, or remove from .claude/skills.",
].join("\n");

/** Two points: beta-skill and alpha-pack:gamma-skill (context "~N", uses "0×"). */
export const SKILL_UNUSED = [
  ...TITLE,
  HEADER,
  "  alpha-skill                              userSettings          -          -     0×  never",
  "  beta-skill                               userSettings        ~80          -     0×  never",
  "  alpha-pack:gamma-skill                   claude.ai sync     ~280          -     0×  never",
  ...USED,
  ...TAIL,
  "2 skills loaded but never used. Each one adds to the system prompt every turn. Disable in /skills, or remove from .claude/skills.",
  "1 skill synced from claude.ai loaded but never used. Each one adds to the system prompt every turn. Disable in /skills, or turn them off on claude.ai — a deleted synced copy is re-downloaded on the next sync.",
].join("\n");
