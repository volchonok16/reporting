import type { ShareLink } from './access.ts';

export interface AccessAudit {
  at: number;
  actorId: string;
  kind: 'link' | 'member' | 'invite' | 'restricted' | 'owner' | 'test';
  credentialChanged?: true;
  target: string | null;
  before: unknown;
  after: unknown;
}

export function linkSettings(link: ShareLink | undefined) {
  return link ? { mode: link.mode, role: link.role, teamId: link.teamId ?? null, hasPassword: Boolean(link.passwordHash), expiresAt: link.expiresAt, guests: Boolean(link.guests) } : null;
}

interface AuditedAccess {
  ownerId: string;
  members?: { userId: string; role: string }[];
  invites?: { email: string; role: string; expiresAt: number }[];
  link?: ShareLink;
  restricted?: boolean;
  accessAudit?: AccessAudit[];
}

export function recordAccess<T extends AuditedAccess>(previous: T, next: T, actorId: string): T {
  const entries: AccessAudit[] = [];
  const at = Date.now();
  const add = (kind: AccessAudit['kind'], target: string | null, before: unknown, after: unknown, force = false) => {
    if (force || JSON.stringify(before) !== JSON.stringify(after)) entries.push({ at, actorId, kind, target, before, after, ...(force ? { credentialChanged: true } : {}) });
  };
  add('link', null, linkSettings(previous.link), linkSettings(next.link),
    previous.link?.token !== next.link?.token || previous.link?.passwordHash !== next.link?.passwordHash);
  add('owner', null, previous.ownerId, next.ownerId);
  add('restricted', null, Boolean(previous.restricted), Boolean(next.restricted));
  const diff = (kind: 'member' | 'invite', before: Map<string, unknown>, after: Map<string, unknown>) => {
    for (const key of new Set([...before.keys(), ...after.keys()])) add(kind, key, before.get(key) ?? null, after.get(key) ?? null);
  };
  const members = (file: AuditedAccess) => new Map((file.members ?? []).map((m) => [m.userId, m.role]));
  const invites = (file: AuditedAccess) => new Map((file.invites ?? []).map((i) => [i.email, { role: i.role, expiresAt: i.expiresAt }]));
  diff('member', members(previous), members(next));
  diff('invite', invites(previous), invites(next));
  return entries.length ? { ...next, accessAudit: [...(previous.accessAudit ?? []), ...entries].slice(-1000) } : next;
}
