import { isId, logError } from '../common.js';
import { rules, limits, payload } from './automod-rules.js';

function sameOwner(item, desired, me) {
  return item.creator_id === me && item.name === desired.name &&
    item.trigger_type === desired.trigger_type && item.event_type === desired.event_type;
}

function equivalent(item, desired) {
  return desired.trigger_type === 1 && item.trigger_type === 1 &&
    Object.entries(desired.trigger_metadata).every(([key, terms]) =>
      terms.every(term => item.trigger_metadata?.[key]?.includes(term)));
}

// Only the configured GUILD_ID is a valid destination. Neither an interaction
// nor another guild's gateway event can supply a target to this service.
export class AutoMod {
  session = null;
  next = Infinity;
  running = null;

  constructor(api, home) {
    this.api = api;
    this.home = home;
    this.path = '/guilds/' + home + '/auto-moderation/rules';
  }

  start(me) {
    if (!isId(me) || !isId(this.home) || this.session?.me === me) return;
    this.session = { me };
    this.next = 0;
  }

  stop() {
    this.session = null;
    this.next = Infinity;
  }

  tick(now = Date.now()) {
    if (this.running) return this.running;
    const session = this.session;
    if (!session || now < this.next) return;
    this.next = Infinity;
    this.running = this.sync(session).catch(error => {
      if (this.session !== session) return;
      // Re-read Discord before any retry, including a lost create response.
      this.next = Date.now() + 60000;
      const hint = error.status === 403 ? 'Give X Bot Manage Server permission. ' : '';
      logError('AutoMod: '+hint+'Retry in 60 seconds.', error);
    }).finally(() => { this.running = null; });
    return this.running;
  }

  async sync(session) {
    const existing = await this.api.send('GET', this.path);
    if (this.session !== session) return;
    if (!Array.isArray(existing) || !existing.every(r => r?.guild_id === this.home &&
      isId(r.id) && isId(r.creator_id) && Number.isInteger(r.trigger_type) &&
      Number.isInteger(r.event_type) && typeof r.name === 'string' && typeof r.enabled === 'boolean') ||
      new Set(existing.map(r=>r.id)).size !== existing.length) {
      throw new Error('Invalid AutoMod rule list');
    }

    const seen = new Set(existing.map(r=>r.id));
    const slots = new Map(limits);
    for (const r of existing) {
      if (slots.has(r.trigger_type)) slots.set(r.trigger_type, slots.get(r.trigger_type)-1);
    }

    let active = 0, added = 0, resumed = 0;
    for (const rule of rules) {
      if (session !== this.session) return;
      const desired = payload(rule);
      const same = existing.filter(r => r.name === desired.name);
      const own = same.filter(r => sameOwner(r,desired,session.me));
      const item = own.length === 1 ? own[0] : null;
      if (item?.enabled) { active++; continue; }
      if (!item) {
        const reason = same.length ? 'name conflict' :
          existing.some(r => equivalent(r,desired)) ? 'similar filter exists' :
          slots.get(rule.type) <= 0 ? 'no free slot' : null;
        if (reason) {
          console.warn('AutoMod skipped '+rule.label+' ('+reason+').');
          continue;
        }
      }

      try {
        // Preserve exemptions and customized actions on a previously paused rule.
        const saved = item
          ? await this.api.send('PATCH',this.path+'/'+item.id,{enabled:true})
          : await this.api.send('POST',this.path,desired);
        if (session !== this.session) return;
        if (!isId(saved?.id) || saved.guild_id !== this.home || saved.enabled !== true ||
            !sameOwner(saved,desired,session.me) || (item ? saved.id !== item.id : seen.has(saved.id))) {
          throw new Error('Unexpected AutoMod response');
        }
        if (item) resumed++;
        else {
          seen.add(saved.id);
          slots.set(rule.type,slots.get(rule.type)-1);
          added++;
        }
        active++;
      } catch (error) {
        // A single unsupported trigger must not prevent other valid rules.
        if (error.status !== 400) throw error;
        logError('AutoMod rejected '+rule.label, error);
      }
    }
    console.info('AutoMod: '+active+'/'+rules.length+' active in configured server. Created '+added+
      ', re-enabled '+resumed+', skipped '+(rules.length-active)+'.');
  }
}
