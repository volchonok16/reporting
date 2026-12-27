import { useCallback, useEffect, useRef, useState } from 'react'
import { getJson, postJson } from './api'
import { playNotificationSound } from './notificationSound'
import { notifyProblem, notifySuccess, notifyWarning } from './toast'
import type { Department } from './org/types'

type NotificationDelivery = 'inbox' | 'popup'

type AppNotification = {
  id: number
  title: string
  body: string
  audience: 'all' | 'users' | 'departments'
  delivery: NotificationDelivery
  createdAt: string
  readAt?: string | null
  isRead: boolean
}

type OrgUserOption = {
  id: number
  email: string
  employeeName?: string | null
  status: string
}

type NotificationBellProps = {
  canManageOrg: boolean
  enabled: boolean
}

type Audience = 'all' | 'users' | 'departments'
type InboxFilter = 'all' | 'unread'

const UNREAD_POLL_MS = 30000
const POPUP_POLL_MS = 3000

function formatWhen(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function NotificationBell({ canManageOrg, enabled }: NotificationBellProps) {
  const [open, setOpen] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>('all')
  const [items, setItems] = useState<AppNotification[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(false)
  const [centerPopup, setCenterPopup] = useState<AppNotification | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const lastUnreadRef = useRef(0)
  const unreadInitializedRef = useRef(false)
  const knownUnreadIdsRef = useRef<Set<number>>(new Set())
  const popupQueueRef = useRef<AppNotification[]>([])

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [audience, setAudience] = useState<Audience>('all')
  const [delivery, setDelivery] = useState<NotificationDelivery>('inbox')
  const [users, setUsers] = useState<OrgUserOption[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([])
  const [selectedDepartmentIds, setSelectedDepartmentIds] = useState<number[]>([])
  const [sending, setSending] = useState(false)
  const [pickerLoading, setPickerLoading] = useState(false)

  const registerUnreadIncrease = useCallback((count: number, playSound = true) => {
    if (unreadInitializedRef.current && playSound && count > lastUnreadRef.current) {
      playNotificationSound('inbox')
    }
    unreadInitializedRef.current = true
    lastUnreadRef.current = count
  }, [])

  const claimPopups = useCallback(async () => {
    if (!enabled) return
    try {
      const popups = await getJson<AppNotification[]>('/api/notifications/popup')
      if (popups.length === 0) return
      popupQueueRef.current.push(...popups)
      setCenterPopup((current) => {
        if (current) return current
        const next = popupQueueRef.current.shift()
        if (!next) return null
        playNotificationSound('popup')
        return next
      })
    } catch {
      /* тихий poll */
    }
  }, [enabled])

  const refreshUnread = useCallback(async () => {
    if (!enabled) return
    try {
      const data = await getJson<{ count: number }>('/api/notifications/unread-count')
      const previous = lastUnreadRef.current
      registerUnreadIncrease(data.count)
      setUnread(data.count)
      if (data.count > previous) {
        void claimPopups()
      }
    } catch {
      /* тихий poll */
    }
  }, [enabled, registerUnreadIncrease, claimPopups])

  const loadInbox = useCallback(async () => {
    if (!enabled) return
    setLoading(true)
    try {
      const unreadOnly = inboxFilter === 'unread'
      const data = await getJson<AppNotification[]>(
        `/api/notifications?limit=100${unreadOnly ? '&unreadOnly=true' : ''}`,
      )
      setItems(data)
      for (const item of data) {
        if (!item.isRead) knownUnreadIdsRef.current.add(item.id)
      }
    } catch (err) {
      notifyProblem(err, 'Не удалось загрузить уведомления')
    } finally {
      setLoading(false)
    }
  }, [enabled, inboxFilter])

  useEffect(() => {
    if (!enabled) {
      setUnread(0)
      setItems([])
      lastUnreadRef.current = 0
      knownUnreadIdsRef.current = new Set()
      return
    }
    void refreshUnread()
    void claimPopups()
    const unreadTimer = window.setInterval(() => {
      void refreshUnread()
    }, UNREAD_POLL_MS)
    const popupTimer = window.setInterval(() => {
      void claimPopups()
    }, POPUP_POLL_MS)
    return () => {
      window.clearInterval(unreadTimer)
      window.clearInterval(popupTimer)
    }
  }, [enabled, refreshUnread, claimPopups])

  useEffect(() => {
    if (!enabled) return
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      void refreshUnread()
      void claimPopups()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [enabled, refreshUnread, claimPopups])

  useEffect(() => {
    if (!open || !enabled) return
    void loadInbox()
  }, [open, enabled, loadInbox])

  useEffect(() => {
    if (!open) setInboxFilter('all')
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  useEffect(() => {
    if (!composeOpen || !canManageOrg) return
    setPickerLoading(true)
    void Promise.all([
      getJson<OrgUserOption[]>('/api/org/users'),
      getJson<Department[]>('/api/org/departments'),
    ])
      .then(([userRows, deptRows]) => {
        setUsers(userRows.filter((row) => row.status === 'active'))
        setDepartments(deptRows.filter((row) => row.isActive))
      })
      .catch((err) => notifyProblem(err, 'Не удалось загрузить получателей'))
      .finally(() => setPickerLoading(false))
  }, [composeOpen, canManageOrg])

  const markOneRead = async (item: AppNotification) => {
    if (item.isRead) return
    try {
      const updated = await postJson<AppNotification>(`/api/notifications/${item.id}/read`, {})
      setItems((current) =>
        inboxFilter === 'unread'
          ? current.filter((row) => row.id !== updated.id)
          : current.map((row) => (row.id === updated.id ? updated : row)),
      )
      setUnread((count) => Math.max(0, count - 1))
      lastUnreadRef.current = Math.max(0, lastUnreadRef.current - 1)
      knownUnreadIdsRef.current.delete(updated.id)
    } catch (err) {
      notifyProblem(err, 'Не удалось отметить прочитанным')
    }
  }

  const dismissCenterPopup = async () => {
    if (!centerPopup) return
    const current = centerPopup
    const next = popupQueueRef.current.shift() ?? null
    setCenterPopup(next)
    if (next) {
      playNotificationSound('popup')
    }
    try {
      await postJson<AppNotification>(`/api/notifications/${current.id}/read`, {})
      setItems((rows) =>
        inboxFilter === 'unread'
          ? rows.filter((row) => row.id !== current.id)
          : rows.map((row) => (row.id === current.id ? { ...row, isRead: true } : row)),
      )
      setUnread((count) => Math.max(0, count - 1))
      lastUnreadRef.current = Math.max(0, lastUnreadRef.current - 1)
      knownUnreadIdsRef.current.delete(current.id)
    } catch (err) {
      notifyProblem(err, 'Не удалось отметить прочитанным')
    }
  }

  const markAll = async () => {
    try {
      await postJson<{ updated: number }>('/api/notifications/read-all', {})
      setUnread(0)
      lastUnreadRef.current = 0
      knownUnreadIdsRef.current = new Set()
      if (inboxFilter === 'unread') {
        setItems([])
      } else {
        void loadInbox()
      }
    } catch (err) {
      notifyProblem(err, 'Не удалось отметить все прочитанными')
    }
  }

  const toggleId = (list: number[], id: number): number[] =>
    list.includes(id) ? list.filter((value) => value !== id) : [...list, id]

  const sendNotification = async () => {
    if (!canManageOrg) {
      notifyWarning('Отправлять уведомления может только администратор')
      return
    }
    const trimmedTitle = title.trim()
    const trimmedBody = body.trim()
    if (!trimmedTitle || !trimmedBody) {
      notifyWarning('Заполните заголовок и текст')
      return
    }
    if (audience === 'users' && selectedUserIds.length === 0) {
      notifyWarning('Выберите хотя бы одного пользователя')
      return
    }
    if (audience === 'departments' && selectedDepartmentIds.length === 0) {
      notifyWarning('Выберите хотя бы один отдел')
      return
    }
    setSending(true)
    try {
      const result = await postJson<{ id: number; recipientCount: number }>('/api/notifications', {
        title: trimmedTitle,
        body: trimmedBody,
        audience,
        delivery,
        orgUserIds: audience === 'users' ? selectedUserIds : [],
        departmentIds: audience === 'departments' ? selectedDepartmentIds : [],
      })
      notifySuccess(`Отправлено получателям: ${result.recipientCount}`)
      setComposeOpen(false)
      setTitle('')
      setBody('')
      setAudience('all')
      setDelivery('inbox')
      setSelectedUserIds([])
      setSelectedDepartmentIds([])
      void claimPopups()
      void refreshUnread()
      if (open) void loadInbox()
    } catch (err) {
      notifyProblem(err, 'Не удалось отправить уведомление')
    } finally {
      setSending(false)
    }
  }

  if (!enabled) return null

  return (
    <>
      <div className={`notification-bell${open ? ' is-open' : ''}`} ref={rootRef}>
        <button
          type="button"
          className="notification-bell-btn"
          aria-expanded={open}
          aria-label={unread > 0 ? `Уведомления, непрочитанных: ${unread}` : 'Уведомления'}
          title="Уведомления"
          onClick={() => setOpen((current) => !current)}
        >
          <span className="notification-bell-icon" aria-hidden>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M15 17H9a4 4 0 0 1-4-4V10a7 7 0 0 1 14 0v3a4 4 0 0 1-4 4Z" />
              <path d="M10 17a2 2 0 0 0 4 0" />
              <path d="M12 3v1" />
            </svg>
          </span>
          {unread > 0 ? <span className="notification-bell-badge">{unread > 99 ? '99+' : unread}</span> : null}
        </button>

        {open ? (
          <div className="notification-bell-panel" role="dialog" aria-label="Уведомления">
            <div className="notification-bell-panel-head">
              <strong>Уведомления</strong>
              <div className="notification-bell-panel-actions">
                {canManageOrg ? (
                  <button
                    type="button"
                    className="btn-ghost notification-bell-action"
                    onClick={() => {
                      setOpen(false)
                      setComposeOpen(true)
                    }}
                  >
                    Отправить
                  </button>
                ) : null}
                {unread > 0 ? (
                  <button type="button" className="btn-ghost notification-bell-action" onClick={() => void markAll()}>
                    Прочитать все
                  </button>
                ) : null}
              </div>
            </div>
            <div className="notification-bell-filters" role="group" aria-label="Какие уведомления показать">
              <button
                type="button"
                className={`notification-bell-filter${inboxFilter === 'all' ? ' is-selected' : ''}`}
                aria-pressed={inboxFilter === 'all'}
                onClick={() => setInboxFilter('all')}
              >
                Все
              </button>
              <button
                type="button"
                className={`notification-bell-filter${inboxFilter === 'unread' ? ' is-selected' : ''}`}
                aria-pressed={inboxFilter === 'unread'}
                onClick={() => setInboxFilter('unread')}
              >
                Непрочитанные
              </button>
            </div>
            <div className="notification-bell-list">
              {loading && items.length === 0 ? <p className="notification-bell-empty">Загрузка…</p> : null}
              {!loading && items.length === 0 ? (
                <p className="notification-bell-empty">
                  {inboxFilter === 'unread' ? 'Нет непрочитанных' : 'Нет уведомлений'}
                </p>
              ) : null}
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`notification-bell-item${item.isRead ? '' : ' is-unread'}`}
                  onClick={() => void markOneRead(item)}
                >
                  <span className="notification-bell-item-title">{item.title}</span>
                  <span className="notification-bell-item-body">{item.body}</span>
                  <span className="notification-bell-item-meta">
                    {item.delivery === 'popup' ? 'Окно · ' : ''}
                    {formatWhen(item.createdAt)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {centerPopup ? (
        <div className="notification-center-backdrop" role="presentation">
          <div
            className="notification-center-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="notification-center-title"
            aria-describedby="notification-center-body"
          >
            <h2 id="notification-center-title" className="notification-center-title">
              {centerPopup.title}
            </h2>
            <p id="notification-center-body" className="notification-center-body">
              {centerPopup.body}
            </p>
            <div className="notification-center-footer">
              <button type="button" className="btn-primary" onClick={() => void dismissCenterPopup()}>
                Понятно
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {composeOpen ? (
        <div className="notification-compose-backdrop" role="presentation" onClick={() => setComposeOpen(false)}>
          <div
            className="notification-compose-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Отправить уведомление"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="notification-compose-head">
              <h2>Новое уведомление</h2>
              <button type="button" className="btn-ghost" onClick={() => setComposeOpen(false)}>
                Закрыть
              </button>
            </div>

            <label className="notification-compose-field">
              <span>Заголовок</span>
              <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={255} />
            </label>

            <label className="notification-compose-field">
              <span>Текст</span>
              <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={4} maxLength={4000} />
            </label>

            <fieldset className="notification-compose-audience">
              <legend>Тип</legend>
              <label>
                <input
                  type="radio"
                  name="notification-delivery"
                  checked={delivery === 'inbox'}
                  onChange={() => setDelivery('inbox')}
                />
                В колокольчик
              </label>
              <label>
                <input
                  type="radio"
                  name="notification-delivery"
                  checked={delivery === 'popup'}
                  onChange={() => setDelivery('popup')}
                />
                Колокольчик + окно по центру
              </label>
            </fieldset>

            <fieldset className="notification-compose-audience">
              <legend>Кому</legend>
              <label>
                <input
                  type="radio"
                  name="notification-audience"
                  checked={audience === 'all'}
                  onChange={() => setAudience('all')}
                />
                Всем пользователям
              </label>
              <label>
                <input
                  type="radio"
                  name="notification-audience"
                  checked={audience === 'users'}
                  onChange={() => setAudience('users')}
                />
                Выбранным пользователям
              </label>
              <label>
                <input
                  type="radio"
                  name="notification-audience"
                  checked={audience === 'departments'}
                  onChange={() => setAudience('departments')}
                />
                По отделам
              </label>
            </fieldset>

            {audience === 'users' ? (
              <div className="notification-compose-picker">
                {pickerLoading ? <p>Загрузка пользователей…</p> : null}
                {!pickerLoading && users.length === 0 ? <p>Нет активных пользователей</p> : null}
                {users.map((user) => (
                  <label key={user.id} className="notification-compose-option">
                    <input
                      type="checkbox"
                      checked={selectedUserIds.includes(user.id)}
                      onChange={() => setSelectedUserIds((current) => toggleId(current, user.id))}
                    />
                    <span>
                      {user.employeeName ? `${user.employeeName} · ` : ''}
                      {user.email}
                    </span>
                  </label>
                ))}
              </div>
            ) : null}

            {audience === 'departments' ? (
              <div className="notification-compose-picker">
                {pickerLoading ? <p>Загрузка отделов…</p> : null}
                {!pickerLoading && departments.length === 0 ? <p>Нет активных отделов</p> : null}
                {departments.map((department) => (
                  <label key={department.id} className="notification-compose-option">
                    <input
                      type="checkbox"
                      checked={selectedDepartmentIds.includes(department.id)}
                      onChange={() =>
                        setSelectedDepartmentIds((current) => toggleId(current, department.id))
                      }
                    />
                    <span>
                      {department.name}
                      {department.memberCount ? ` (${department.memberCount})` : ''}
                    </span>
                  </label>
                ))}
              </div>
            ) : null}

            <div className="notification-compose-footer">
              <button type="button" className="btn-secondary" onClick={() => setComposeOpen(false)} disabled={sending}>
                Отмена
              </button>
              <button type="button" className="btn-primary" onClick={() => void sendNotification()} disabled={sending}>
                {sending ? 'Отправка…' : 'Отправить'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
