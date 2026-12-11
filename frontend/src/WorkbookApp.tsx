import { useEffect, useMemo, useRef, useState } from 'react'
import { apiFetch, clearSessionId, getJson } from './api'
import Dashboard from './Dashboard'
import Products from './Products'
import ProductStatusB2B from './ProductStatusB2B'
import GovInitiatives from './GovInitiatives'
import CanvasStudio from './CanvasStudio'
import DocPlan from './DocPlan'
import Roadmap from './Roadmap'
import Departments from './org/Departments'
import Planning from './planning/Planning'
import Voice from './Voice'
import DogtagsManager from './DogtagsManager'
import EmployeeProfile from './org/EmployeeProfile'
import OrgPhoto from './org/OrgPhoto'
import ThemeToggle from './ThemeToggle'
import NotificationBell from './NotificationBell'
import BrandLogo from './BrandLogo'
import MaintenancePanel from './MaintenancePanel'
import type { AppRole } from './App'
import { loadActiveSheet, saveActiveSheet, saveB2bPanel, saveDashboardSearch, type SheetId } from './uiState'
import { setBoardDisplayLabels } from './zniDisplay'

type SheetTab = {
  id: SheetId
  label: string
}

const SHEETS: SheetTab[] = [
  { id: 'zni', label: 'ЗНИ' },
  { id: 'products', label: 'Продукты' },
  { id: 'product-status-b2b', label: 'Статус продукта B2B' },
  { id: 'gov-initiatives', label: 'Госинициативы' },
  { id: 'canvas-studio', label: 'Симметрика' },
  { id: 'docplan', label: 'Доска' },
  { id: 'departments', label: 'Staffing' },
  { id: 'planning', label: 'Планирование' },
  { id: 'voice', label: 'Voice' },
  { id: 'dogtags-manager', label: 'Dogtags Manager' },
]

type WorkbookAppProps = {
  appRole: AppRole
  canSyncTfs: boolean
  canManageOrg: boolean
  canExportZni: boolean
  isSuperAdmin: boolean
  unlockableOfficeGids: string[]
  voiceOnly: boolean
  planningAccess: boolean
  otherUser: boolean
  pageAccessRestricted: boolean
  allowedPageKeys: string[]
  orgUserId: number | null
  orgEmployeeId: number | null
  orgEmployeePhotoUrl: string | null
  accountLabel: string | null
  onAuthRefresh: () => void
  onLogout: () => void
}

export default function WorkbookApp({
  appRole,
  canSyncTfs,
  canManageOrg,
  canExportZni,
  isSuperAdmin,
  unlockableOfficeGids,
  voiceOnly,
  planningAccess,
  otherUser,
  pageAccessRestricted,
  allowedPageKeys,
  orgUserId,
  orgEmployeeId,
  orgEmployeePhotoUrl,
  accountLabel,
  onAuthRefresh,
  onLogout,
}: WorkbookAppProps) {
  const visibleSheets = useMemo(() => {
    // Суперадмин — все вкладки.
    if (isSuperAdmin) {
      return SHEETS
    }
    // «Voice сервисы»: только вкладка Voice. Без флага — все обычные вкладки + Voice.
    if (voiceOnly) {
      return SHEETS.filter((sheet) => sheet.id === 'voice')
    }
    let sheets =
      appRole === 'roadmap'
        ? SHEETS.filter((sheet) => sheet.id === 'departments' || sheet.id === 'voice')
        : SHEETS
    // Планирование — только при явном доступе к вкладке (или админ).
    if (!planningAccess) {
      sheets = sheets.filter((sheet) => sheet.id !== 'planning')
    }
    if (otherUser || pageAccessRestricted) {
      const allowed = new Set(allowedPageKeys)
      sheets = sheets.filter((sheet) => allowed.has(sheet.id))
    }
    return sheets
  }, [
    appRole,
    voiceOnly,
    planningAccess,
    otherUser,
    pageAccessRestricted,
    allowedPageKeys,
    isSuperAdmin,
  ])
  const visibleSheetIds = useMemo(() => new Set(visibleSheets.map((sheet) => sheet.id)), [visibleSheets])
  const [activeSheet, setActiveSheet] = useState<SheetId>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('sheet')
    if (fromUrl === 'product-status-b2b' && !voiceOnly) {
      saveB2bPanel('status')
      return 'product-status-b2b'
    }
    if (fromUrl === 'canvas-studio' && !voiceOnly) {
      return 'canvas-studio'
    }
    if (fromUrl === 'docplan' && !voiceOnly) {
      return 'docplan'
    }
    if (fromUrl === 'dogtags-manager' && !voiceOnly) return 'dogtags-manager'
    const saved = loadActiveSheet()
    let candidate: SheetId
    if (voiceOnly) {
      candidate = 'voice'
    } else if (appRole === 'roadmap') {
      candidate = saved === 'departments' || saved === 'voice' ? saved : 'departments'
    } else {
      candidate = saved === 'roadmap' ? 'zni' : saved
    }
    return candidate
  })
  const [profileOpen, setProfileOpen] = useState(false)
  const [maintenanceOpen, setMaintenanceOpen] = useState(false)
  const headerRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!visibleSheetIds.has(activeSheet)) {
      setActiveSheet(visibleSheets[0]?.id ?? 'zni')
    }
  }, [activeSheet, visibleSheetIds, visibleSheets])

  useEffect(() => {
    saveActiveSheet(activeSheet)
  }, [activeSheet])

  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get('sheet') !== 'product-status-b2b') return
    url.searchParams.delete('sheet')
    const next = `${url.pathname}${url.search}${url.hash}`
    window.history.replaceState({}, '', next)
  }, [])

  useEffect(() => {
    if (voiceOnly) return
    void getJson<Array<{ code: string; name: string; displayName: string }>>('/api/boards')
      .then((items) => setBoardDisplayLabels(items))
      .catch(() => {
        /* подписи досок подтянутся при открытии вкладки ЗНИ */
      })
  }, [voiceOnly])

  useEffect(() => {
    const el = headerRef.current
    if (!el) return
    const syncOffset = () => {
      document.documentElement.style.setProperty('--workbook-header-offset', `${el.offsetHeight}px`)
    }
    syncOffset()
    const ro = new ResizeObserver(syncOffset)
    ro.observe(el)
    return () => {
      ro.disconnect()
      document.documentElement.style.removeProperty('--workbook-header-offset')
    }
  }, [voiceOnly, visibleSheets.length])

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' })
    clearSessionId()
    onLogout()
  }

  return (
    <div className={`workbook${voiceOnly ? ' workbook-voice-only' : ''}`}>
      <header ref={headerRef} className="workbook-header">
        <nav className="workbook-tabs" aria-label="Вкладки книги">
          {!voiceOnly ? (
            <div className="workbook-brand" aria-hidden="true">
              <BrandLogo variant="mark" height={26} />
            </div>
          ) : null}
          {voiceOnly ? (
            <span className="workbook-tab workbook-tab-active workbook-voice-title" aria-current="page">
              Voice
            </span>
          ) : (
            visibleSheets.map((sheet) => (
              <button
                key={sheet.id}
                type="button"
                className={`workbook-tab${activeSheet === sheet.id ? ' workbook-tab-active' : ''}`}
                onClick={() => setActiveSheet(sheet.id)}
                aria-selected={activeSheet === sheet.id}
              >
                {sheet.label}
              </button>
            ))
          )}
        </nav>
        <div className="workbook-header-tools">
          <ThemeToggle compact />
          {canManageOrg ? (
            <button
              type="button"
              className="workbook-tab"
              onClick={() => setMaintenanceOpen(true)}
              title="Режим обслуживания и массовый logout"
            >
              Обслуживание
            </button>
          ) : null}
          <NotificationBell canManageOrg={canManageOrg} enabled={orgUserId != null} />
          <div className="workbook-header-account">
            {!voiceOnly ? (
              <button
                type="button"
                className="workbook-tab workbook-profile-btn"
                onClick={() => setProfileOpen(true)}
                title="Личный кабинет"
              >
                <OrgPhoto
                  url={orgEmployeePhotoUrl}
                  name={accountLabel ?? 'Пользователь'}
                  className="workbook-header-avatar-img"
                  placeholderClassName="workbook-header-avatar"
                />
                <span className="workbook-profile-label">{accountLabel ?? 'Пользователь'}</span>
              </button>
            ) : (
              <span className="workbook-profile-label">{accountLabel ?? 'Пользователь'}</span>
            )}
            <button type="button" className="workbook-tab" onClick={() => void handleLogout()}>
              Выйти
            </button>
          </div>
        </div>
      </header>

      <div className="workbook-content">
        {activeSheet === 'zni' ? (
          <Dashboard
            canSyncTfs={canSyncTfs}
            canManageOrg={canManageOrg}
            canExportZni={canExportZni}
          />
        ) : activeSheet === 'products' ? (
          <Products canSyncTfs={canSyncTfs} />
        ) : activeSheet === 'roadmap' ? (
          <div className="app app-roadmap">
            <Roadmap
              canSyncTfs={canSyncTfs}
              canEditPriority={appRole === 'full'}
              canEditComment
              canEditBusinessValue={appRole === 'full'}
            />
          </div>
        ) : activeSheet === 'departments' ? (
          <div className="app">
            <Departments
              canManage={canManageOrg}
              isSuperAdmin={isSuperAdmin}
              orgEmployeeId={orgEmployeeId}
            />
          </div>
        ) : activeSheet === 'gov-initiatives' ? (
          <div className="app">
            <GovInitiatives canManageOrg={canManageOrg} />
          </div>
        ) : activeSheet === 'canvas-studio' ? (
          <CanvasStudio />
        ) : activeSheet === 'docplan' ? (
          <DocPlan />
        ) : activeSheet === 'planning' ? (
          <div className="app">
            <Planning
              onNavigateToZni={(requestNumber) => {
                saveDashboardSearch(requestNumber)
                setActiveSheet('zni')
              }}
            />
          </div>
        ) : activeSheet === 'voice' ? (
          <Voice />
        ) : activeSheet === 'dogtags-manager' ? (
          <DogtagsManager />
        ) : (
          <div className="app">
            <ProductStatusB2B
              canManageOrg={canManageOrg}
              isSuperAdmin={isSuperAdmin}
              unlockableOfficeGids={unlockableOfficeGids}
            />
          </div>
        )}
      </div>

      {profileOpen && !voiceOnly ? (
        <EmployeeProfile
          isSuperAdmin={isSuperAdmin}
          onClose={() => {
            setProfileOpen(false)
            onAuthRefresh()
          }}
        />
      ) : null}

      {maintenanceOpen && canManageOrg ? (
        <MaintenancePanel
          onClose={() => setMaintenanceOpen(false)}
          onChanged={() => onAuthRefresh()}
        />
      ) : null}
    </div>
  )
}
