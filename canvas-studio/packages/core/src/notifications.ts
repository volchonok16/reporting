export type NotificationTarget =
  | { kind: 'file'; fileId: string; commentId?: string; nodeId?: string; review?: true }
  | { kind: 'team'; teamId: string };

export interface AccountNotification {
  id: string;
  kind: 'mention' | 'file-invite' | 'team-invite' | 'branch-merged' | 'file-review' | 'file-review-accepted' | 'file-review-changes';
  actor: string;
  target: NotificationTarget;
  targetName: string;
  createdAt: number;
  read: boolean;
}
