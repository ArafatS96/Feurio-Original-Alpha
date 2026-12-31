// Discord API v10. Each entry consumes one native rule, regardless of word count.
// Keep IDs and names stable so a fresh process can recognize existing rules.
export const limits = new Map([[1,6], [3,1], [4,1], [5,1], [6,1]]);
const keywords = words => ({ keyword_filter: words.map(w => '*' + w + '*') });

export const rules = [
  { id:'spam', label:'Spam', type:3, detail:'Discord’s spam filter' },
  { id:'invites', label:'Discord invites', type:1, detail:'Discord invite links, including your own',
    metadata:{ regex_patterns:[String.raw`(?i)\b(?:discord\.gg/|discord(?:app)?\.com/invite/)[a-z0-9_-]+`] } },
  { id:'language', label:'Bad words', type:4, detail:'Discord’s profanity and slur lists',
    metadata:{ presets:[1,3] } },
  { id:'mentions', label:'Mass mentions', type:5, detail:'more than 5 unique mentions or a mention raid',
    metadata:{ mention_total_limit:5, mention_raid_protection_enabled:true } },
  { id:'scams', label:'Scams', type:1, detail:'selected lookalike links and fake Nitro offers',
    metadata:{ ...keywords(['claim your free nitro now','scan this qr for free nitro','free nitro generator','click here to claim free nitro']),
      regex_patterns:[String.raw`(?i)\b(?:d[i1]sc[o0]rd[-.]n[i1]tr[o0]|d[i1]sc[o0]rd[-.]g[i1]fts?|steamcommunit[yv][-.]gifts?|ste[a4]mcommunnity|steamcornmunity|dlscord)\.(?:com|net|org|ru|xyz|click|top|site|gift|shop)\b`] } },
  { id:'ads', label:'Advertising', type:1, detail:'selected English promotional phrases',
    metadata:keywords(['buy discord members','buy cheap server boosts','dm me for paid promotion',
      'selling discord members','buy fake followers','buy discord server members','selling cheap server boosts']) },
  { id:'secrets', label:'Credential requests', type:1, detail:'requests for OTPs, passwords or backup codes',
    metadata:keywords(['send me your otp','send me your password','dm your backup codes','send your login code',
      'dm me your security code','send your password to me','send me your verification code']) },
  { id:'cheats', label:'Cheat sales', type:1, detail:'selected cheat and aimbot promotions',
    metadata:keywords(['buy undetected cheats','selling aimbot','dm for wallhack','buy undetected aimbot',
      'dm to buy cheats','selling undetected wallhacks']) },
  { id:'impersonation', label:'Fake support', type:1, detail:'fake ban appeals and verification demands',
    metadata:keywords(['accidentally reported your steam account','accidentally reported your discord account',
      'contact this admin to avoid a ban','verify your account by scanning this qr','add this moderator to avoid suspension']) },
  { id:'profile', label:'Profile scams', type:6, detail:'restrict text and voice for matching fake giveaway profiles',
    metadata:keywords(['dm me for free nitro','free nitro in bio','free steam keys in bio','dm for free steam keys']) }
];

export function payload(rule) {
  const profile = rule.type === 6;
  return {
    name:'X Bot • ' + rule.label,
    event_type:profile ? 2 : 1,
    trigger_type:rule.type,
    ...(rule.metadata ? {trigger_metadata:rule.metadata} : {}),
    actions:[{type:profile ? 4 : 1}],
    enabled:true
  };
}
