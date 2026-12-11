import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { apiFetch, getJson, readApiError } from './api'
import { notifyError, notifyLoading, notifyProblem, notifySuccess, notifyWarning, updateLoading } from './toast'
import { loadDashboardUiState, saveDashboardUiState } from './uiState'
import { boardNameLabel, setBoardDisplayLabels } from './zniDisplay'
import {
  startZniColumnResize,
  type ZniColumnKey,
  type ZniColumnWidths,
} from './zniColumnResize'
import { EctAcceptanceField } from './EctAcceptanceField'

type ZniCategory = {
  id: number
  name: string
  sortOrder: number
  isActive: boolean
}

const ALL_BOARDS = 'all'
const DIGITAL_BOARD = 'digital_streams_b2b'

type Board = {
  code: string
  name: string
  displayName: string
  memberCodes?: string[]
}

function canonicalBoardCode(items: Board[], code: string): string {
  if (items.some((board) => board.code === code)) return code
  const grouped = items.find((board) => (board.memberCodes ?? []).includes(code))
  return grouped?.code ?? code
}

type LinkedError = {
  id: string
  title: string
  url?: string | null
}

type LinkedEnvironment = {
  key: string
  label: string
  zniId: string
  status?: string | null
  boardColumn?: string | null
  url?: string | null
}

type QuarterOption = {
  key: string
  label: string
}

type TagFilterGroup = {
  key: string
  label: string
  tags: string[]
  subsectionPrefixes: string[]
}

type ChangeRequest = {
  number: string
  rowType?: 'change_request' | 'error'
  title: string
  url?: string | null
  status?: string | null
  boardColumn?: string | null
  startDate?: string | null
  releaseDate?: string | null
  plannedDate?: string | null
  plannedLabel?: string | null
  planQuarter?: string | null
  plannedRelease?: string | null
  boardName?: string | null
  boardCode?: string | null
  customerName?: string | null
  businessGoal?: string | null
  businessValue?: number | null
  ectResourceReservation?: boolean
  ectAcceptance?: boolean
  ectAcceptanceManual?: boolean
  ectAcceptanceTfs?: boolean
  linkedEnvironments?: LinkedEnvironment[]
  errors: LinkedError[]
  externalPriority?: string | null
  externalCommercialEffect?: string | null
  externalActualPeriod?: string | null
  externalDesiredDate?: string | null
  externalComment?: string | null
  externalPlanQuarter?: string | null
  closedAt?: string | null
  planOverdue?: boolean
  externalCategoryId?: number | null
  externalCategoryName?: string | null
  pilotEnteredAt?: string | null
  missingCustomer?: boolean
  desiredDateFromPlan?: boolean
  actualPeriodFromPilot?: boolean
  actualPeriodFromClosed?: boolean
}

type DashboardData = {
  board: Board | null
  allBoards: boolean
  metrics: {
    totalTasks: number
    tasksWithoutErrors: number
    inProgress: number
    launchingSoon: number
    launched: number
    completed: number
    errorsCount: number
  }
  items: ChangeRequest[]
  totalShown: number
  totalZniShown?: number
  totalErrorsShown?: number
  availableStatuses: string[]
  availableQuarters: QuarterOption[]
  availableCustomers: string[]
  availableTagGroups: TagFilterGroup[]
  actualPeriodEditableStatuses?: string[]
}

function formatDate(value?: string | null): string {
  if (!value) return '—'
  const [year, month, day] = value.split('-')
  if (!year || !month || !day) return value
  return `${day}.${month}.${year}`
}

function formatPlannedDate(item: ChangeRequest): string {
  if (item.plannedLabel) return item.plannedLabel
  return formatDate(item.plannedDate)
}

function hasPlannedDate(item: ChangeRequest): boolean {
  return Boolean(item.plannedLabel || item.plannedDate)
}

function formatEctReservation(value?: boolean): string {
  return value ? 'ДА' : 'НЕТ'
}

function formatLinkedEnvironmentStatus(env: LinkedEnvironment): string {
  const column = env.boardColumn?.trim()
  const status = env.status?.trim()
  if (column && status && column !== status) {
    return `${column} (${status})`
  }
  return column || status || '—'
}

function businessGoalParagraphs(text: string): string[] {
  const paragraphs: string[] = []
  let current: string[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      if (current.length > 0) {
        paragraphs.push(current.join('\n'))
        current = []
      }
    } else {
      current.push(line)
    }
  }
  if (current.length > 0) {
    paragraphs.push(current.join('\n'))
  }
  return paragraphs.length > 0 ? paragraphs : [text]
}

function BusinessGoalText({ text, className }: { text: string; className?: string }) {
  const paragraphs = businessGoalParagraphs(text)
  return (
    <div className={className ?? 'zni-detail-text'}>
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="zni-detail-paragraph">
          {paragraph}
        </p>
      ))}
    </div>
  )
}

function customerNameParts(name?: string | null): string[] {
  if (!name?.trim()) return []
  return name.trim().split(/\s+/).slice(0, 3)
}

function isErrorRow(item: ChangeRequest): boolean {
  return item.rowType === 'error'
}

function itemRowKey(item: ChangeRequest): string {
  const prefix = isErrorRow(item) ? 'error' : 'zni'
  return `${prefix}-${item.boardCode ?? item.boardName ?? ''}-${item.number}`
}

function tableColumnCount(allBoards: boolean, externalFieldsVisible: boolean): number {
  return (allBoards ? 10 : 9) + (externalFieldsVisible ? 7 : 0)
}

type ColumnMenuOption = {
  value: string
  label: string
}

type ColumnHeaderProps = {
  label: string
  sortOptions?: ColumnMenuOption[]
  sort?: string
  onSortChange?: (value: string) => void
  filterOptions?: ColumnMenuOption[]
  filterValue?: string
  onFilterChange?: (value: string) => void
  columnKey?: ZniColumnKey
  columnWidth?: number
  onColumnResize?: (key: ZniColumnKey, width: number) => void
}

function ColumnResizeHandle({
  columnKey,
  columnWidth,
  onColumnResize,
}: {
  columnKey: ZniColumnKey
  columnWidth?: number
  onColumnResize?: (key: ZniColumnKey, width: number) => void
}) {
  if (!onColumnResize) return null
  return (
    <span
      className="zni-col-resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Изменить ширину столбца"
      onMouseDown={(event: MouseEvent<HTMLSpanElement>) =>
        startZniColumnResize(event, columnKey, columnWidth, onColumnResize)
      }
    />
  )
}

function useDismissOnOutsideClick(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  onDismiss: () => void,
) {
  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (ref.current?.contains(target)) return
      onDismiss()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [open, onDismiss, ref])
}

function ColumnHeader({
  label,
  sortOptions,
  sort,
  onSortChange,
  filterOptions,
  filterValue,
  onFilterChange,
  columnKey,
  columnWidth,
  onColumnResize,
}: ColumnHeaderProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const hasMenu = Boolean(sortOptions?.length || filterOptions?.length)
  const sortActive = Boolean(sortOptions?.some((option) => option.value === sort))
  const filterActive = Boolean(filterValue)
  const isActive = sortActive || filterActive
  const sortMark = sortActive
    ? sort?.endsWith('_asc')
      ? '↑'
      : '↓'
    : null

  const cycleSort = () => {
    if (!sortOptions?.length || !onSortChange) return
    const index = sortOptions.findIndex((option) => option.value === sort)
    const next = sortOptions[(index + 1) % sortOptions.length]
    onSortChange(next.value)
  }

  useDismissOnOutsideClick(menuRef, menuOpen, () => setMenuOpen(false))

  return (
    <th
      className={isActive ? 'th-active' : undefined}
      aria-sort={sortMark === '↑' ? 'ascending' : sortMark === '↓' ? 'descending' : undefined}
    >
      <div className="th-header">
        {sortOptions?.length ? (
          <button
            type="button"
            className="th-sort-label"
            title={`${label}: сортировка`}
            onClick={cycleSort}
          >
            {label}
            {sortMark ? <span className="th-sort-mark">{sortMark}</span> : null}
          </button>
        ) : (
          <span>{label}</span>
        )}
        {hasMenu ? (
          <div ref={menuRef} className={`th-menu${menuOpen ? ' is-open' : ''}`}>
            <button
              type="button"
              className="th-menu-trigger"
              title={`${label}: сортировка и фильтр`}
              aria-label={`${label}: меню`}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((current) => !current)}
            >
              ▾
            </button>
            <div className="th-menu-panel">
              {sortOptions?.length ? (
                <div className="th-menu-section">
                  <div className="th-menu-heading">Сортировка</div>
                  {sortOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`th-menu-item${sort === option.value ? ' is-selected' : ''}`}
                      onClick={() => {
                        onSortChange?.(option.value)
                        setMenuOpen(false)
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {filterOptions?.length ? (
                <div className="th-menu-section">
                  <div className="th-menu-heading">Фильтр</div>
                  {filterOptions.map((option) => (
                    <button
                      key={option.value || '__all__'}
                      type="button"
                      className={`th-menu-item${filterValue === option.value ? ' is-selected' : ''}`}
                      onClick={() => {
                        onFilterChange?.(option.value)
                        setMenuOpen(false)
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {columnKey ? (
        <ColumnResizeHandle
          columnKey={columnKey}
          columnWidth={columnWidth}
          onColumnResize={onColumnResize}
        />
      ) : null}
    </th>
  )
}

function PlainColumnHeader({
  label,
  title,
  columnKey,
  columnWidth,
  onColumnResize,
}: {
  label: string
  title?: string
  columnKey: ZniColumnKey
  columnWidth?: number
  onColumnResize?: (key: ZniColumnKey, width: number) => void
}) {
  return (
    <th title={title}>
      <div className="th-header">
        <span>{label}</span>
      </div>
      <ColumnResizeHandle
        columnKey={columnKey}
        columnWidth={columnWidth}
        onColumnResize={onColumnResize}
      />
    </th>
  )
}

type TagGroupFilterProps = {
  groups: TagFilterGroup[]
  selected: string[]
  label: string
  onToggle: (key: string) => void
}

function TagGroupFilter({ groups, selected, label, onToggle }: TagGroupFilterProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  useDismissOnOutsideClick(menuRef, menuOpen, () => setMenuOpen(false))

  return (
    <div className="tag-group-filter">
      <span className="tag-group-filter-label">Область</span>
      <div
        ref={menuRef}
        className={`tag-group-filter-dropdown${menuOpen ? ' is-open' : ''}`}
      >
        <button
          type="button"
          className="tag-group-filter-trigger"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((current) => !current)}
        >
          {label}
        </button>
        <div className="tag-group-filter-menu" role="group" aria-label="Фильтр по области">
          {groups.map((group) => {
            const active = selected.includes(group.key)
            return (
              <label key={group.key} className={`tag-group-filter-option${active ? ' is-active' : ''}`}>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() => onToggle(group.key)}
                />
                <span className="tag-group-filter-option-label">{group.label}</span>
              </label>
            )
          })}
        </div>
      </div>
    </div>
  )
}

const CUSTOMER_NONE = '__none__'

type CustomerFilterProps = {
  customers: string[]
  selected: string[]
  label: string
  onToggle: (value: string) => void
  onClear: () => void
}

function CustomerFilter({ customers, selected, label, onToggle, onClear }: CustomerFilterProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [query, setQuery] = useState('')

  useDismissOnOutsideClick(menuRef, menuOpen, () => {
    setMenuOpen(false)
    setQuery('')
  })

  const normalizedQuery = query.trim().toLocaleLowerCase('ru-RU')
  const visibleCustomers = normalizedQuery
    ? customers.filter((name) => name.toLocaleLowerCase('ru-RU').includes(normalizedQuery))
    : customers
  const showNone =
    !normalizedQuery || 'не указан'.includes(normalizedQuery) || normalizedQuery.includes('не указ')

  return (
    <div className="tag-group-filter customer-filter">
      <span className="tag-group-filter-label">Заказчик</span>
      <div
        ref={menuRef}
        className={`tag-group-filter-dropdown${menuOpen ? ' is-open' : ''}`}
      >
        <button
          type="button"
          className="tag-group-filter-trigger"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((current) => !current)}
        >
          {label}
        </button>
        <div className="tag-group-filter-menu customer-filter-menu" role="group" aria-label="Фильтр по заказчику">
          <div className="customer-filter-search">
            <input
              type="search"
              value={query}
              placeholder="Поиск заказчика…"
              aria-label="Поиск заказчика"
              onChange={(event) => setQuery(event.target.value)}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            />
          </div>
          {selected.length > 0 ? (
            <button type="button" className="customer-filter-clear" onClick={onClear}>
              Сбросить ({selected.length})
            </button>
          ) : null}
          {showNone ? (
            <label
              className={`tag-group-filter-option${selected.includes(CUSTOMER_NONE) ? ' is-active' : ''}`}
            >
              <input
                type="checkbox"
                checked={selected.includes(CUSTOMER_NONE)}
                onChange={() => onToggle(CUSTOMER_NONE)}
              />
              <span className="tag-group-filter-option-label">Не указан</span>
            </label>
          ) : null}
          {visibleCustomers.map((name) => {
            const active = selected.includes(name)
            return (
              <label key={name} className={`tag-group-filter-option${active ? ' is-active' : ''}`}>
                <input type="checkbox" checked={active} onChange={() => onToggle(name)} />
                <span className="tag-group-filter-option-label">{name}</span>
              </label>
            )
          })}
          {visibleCustomers.length === 0 && !showNone ? (
            <div className="customer-filter-empty">Ничего не найдено</div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

type BusinessValueEditorProps = {
  item: ChangeRequest
  disabled: boolean
  saving: boolean
  onSave: (item: ChangeRequest, value: string) => void
}

function businessValueInputValue(item: ChangeRequest): string {
  return item.businessValue != null ? String(item.businessValue) : ''
}

function BusinessValueEditor({ item, disabled, saving, onSave }: BusinessValueEditorProps) {
  const [draft, setDraft] = useState(businessValueInputValue(item))

  useEffect(() => {
    setDraft(businessValueInputValue(item))
  }, [item.number, item.businessValue])

  const commit = () => {
    const current = businessValueInputValue(item)
    if (draft === current) return
    onSave(item, draft)
  }

  return (
    <input
      type="number"
      min={1}
      step={1}
      className="business-value-input"
      value={draft}
      disabled={disabled || saving}
      placeholder="—"
      title="Ценность для бизнеса (Microsoft.VSTS.Common.BusinessValue в TFS)"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur()
        }
      }}
    />
  )
}

type ExternalFieldKey =
  | 'priority'
  | 'commercialEffect'
  | 'actualPeriod'
  | 'desiredDate'
  | 'comment'
  | 'categoryId'
  | 'planQuarter'

type ExternalFieldEditorProps = {
  item: ChangeRequest
  field: ExternalFieldKey
  inputType?: 'text' | 'date'
  disabled: boolean
  saving: boolean
  title?: string
  derived?: boolean
  derivedHint?: string
  overdue?: boolean
  onSave: (item: ChangeRequest, field: ExternalFieldKey, value: string) => void
}

type CategorySelectProps = {
  item: ChangeRequest
  categories: ZniCategory[]
  disabled: boolean
  saving: boolean
  onSave: (item: ChangeRequest, field: ExternalFieldKey, value: string) => void
}

function externalFieldValue(item: ChangeRequest, field: ExternalFieldKey): string {
  switch (field) {
    case 'priority':
      return item.externalPriority ?? ''
    case 'commercialEffect':
      return item.externalCommercialEffect ?? ''
    case 'actualPeriod':
      return item.externalActualPeriod ?? ''
    case 'desiredDate':
      return (item.externalDesiredDate ?? '').slice(0, 10)
    case 'comment':
      return item.externalComment ?? ''
    case 'planQuarter':
      return item.externalPlanQuarter ?? ''
    case 'categoryId':
      return item.externalCategoryId != null ? String(item.externalCategoryId) : ''
  }
}

function CategorySelect({ item, categories, disabled, saving, onSave }: CategorySelectProps) {
  const currentId = item.externalCategoryId ?? null
  const options = categories.filter((row) => row.isActive || row.id === currentId)
  const value = currentId != null ? String(currentId) : ''

  return (
    <select
      className="business-value-input"
      value={value}
      disabled={disabled || saving}
      title={item.externalCategoryName ?? undefined}
      onChange={(event) => onSave(item, 'categoryId', event.target.value)}
    >
      <option value="">—</option>
      {options.map((row) => (
        <option key={row.id} value={row.id}>
          {row.name}
        </option>
      ))}
    </select>
  )
}

function PlanQuarterSelect({
  item,
  disabled,
  saving,
  onSave,
}: {
  item: ChangeRequest
  disabled: boolean
  saving: boolean
  onSave: (item: ChangeRequest, field: ExternalFieldKey, value: string) => void
}) {
  const stored = item.externalPlanQuarter ?? ''
  const match = /^(\d{4})-Q([1-4])$/.exec(stored)
  const [year, setYear] = useState(match?.[1] ?? '')
  const [quarter, setQuarter] = useState(match?.[2] ?? '')
  useEffect(() => {
    setYear(match?.[1] ?? '')
    setQuarter(match?.[2] ?? '')
  }, [stored])
  const currentYear = new Date().getFullYear()
  const years = new Set<number>()
  for (let offset = -1; offset <= 2; offset += 1) years.add(currentYear + offset)
  if (year) years.add(Number(year))
  const yearOptions = [...years].filter((value) => Number.isFinite(value)).sort((a, b) => a - b)

  const commit = (nextYear: string, nextQuarter: string) => {
    setYear(nextYear)
    setQuarter(nextQuarter)
    if (nextYear && nextQuarter) {
      const next = `${nextYear}-Q${nextQuarter}`
      if (next !== stored) onSave(item, 'planQuarter', next)
      return
    }
    if (!nextYear && !nextQuarter && stored) onSave(item, 'planQuarter', '')
  }

  return (
    <span className="zni-plan-quarter">
      <select
        className="business-value-input"
        value={year}
        disabled={disabled || saving}
        aria-label="Год заявленного квартала"
        onChange={(event) => commit(event.target.value, quarter)}
      >
        <option value="">Год</option>
        {yearOptions.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <select
        className="business-value-input"
        value={quarter}
        disabled={disabled || saving}
        aria-label="Заявленный квартал"
        onChange={(event) => commit(year, event.target.value)}
      >
        <option value="">Q</option>
        <option value="1">Q1</option>
        <option value="2">Q2</option>
        <option value="3">Q3</option>
        <option value="4">Q4</option>
      </select>
    </span>
  )
}

const DEFAULT_ACTUAL_PERIOD_EDITABLE_STATUSES = ['UAT', 'Pilot', 'Closed']

/** Статусы, при которых просроченная желаемая дата не подсвечивается. */
const DESIRED_DATE_OVERDUE_EXEMPT_STATUSES = ['UAT', 'Pilot', 'Closed', 'Rejected']

function actualPeriodEditableStatuses(data: DashboardData | null): string[] {
  const fromApi = data?.actualPeriodEditableStatuses
  if (fromApi && fromApi.length > 0) return fromApi
  return DEFAULT_ACTUAL_PERIOD_EDITABLE_STATUSES
}

function itemMatchesAnyStatus(item: ChangeRequest, allowed: string[]): boolean {
  const statuses = new Set(allowed.map((value) => value.trim().toLowerCase()).filter(Boolean))
  if (statuses.size === 0) return false
  return [item.status, item.boardColumn].some((value) => {
    const token = value?.trim().toLowerCase()
    return Boolean(token && statuses.has(token))
  })
}

function isActualPeriodEditable(item: ChangeRequest, allowed: string[]): boolean {
  return itemMatchesAnyStatus(item, allowed)
}

function todayIsoDateLocal(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function isDesiredDateOverdue(item: ChangeRequest): boolean {
  if (itemMatchesAnyStatus(item, DESIRED_DATE_OVERDUE_EXEMPT_STATUSES)) return false
  const desired = (item.externalDesiredDate ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desired)) return false
  return desired < todayIsoDateLocal()
}

function ExternalFieldEditor({
  item,
  field,
  inputType = 'text',
  disabled,
  saving,
  title,
  derived = false,
  derivedHint,
  overdue = false,
  onSave,
}: ExternalFieldEditorProps) {
  const [draft, setDraft] = useState(externalFieldValue(item, field))

  useEffect(() => {
    setDraft(externalFieldValue(item, field))
  }, [
    item.number,
    item.externalPriority,
    item.externalCommercialEffect,
    item.externalActualPeriod,
    item.externalDesiredDate,
    item.externalComment,
    item.externalCategoryId,
    field,
  ])

  const commit = () => {
    if (draft === externalFieldValue(item, field)) return
    onSave(item, field, draft)
  }

  const className = [
    'business-value-input',
    derived ? 'zni-field-derived' : '',
    overdue ? 'zni-field-overdue' : '',
    field === 'comment' ? 'zni-comment-input' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const fieldTitle =
    title ??
    (overdue
      ? 'Желаемая дата раньше текущей'
      : derived
        ? derivedHint
        : field === 'comment'
          ? draft || undefined
          : undefined)

  if (field === 'comment') {
    return (
      <textarea
        className={className}
        value={draft}
        disabled={disabled || saving}
        placeholder="—"
        title={fieldTitle}
        rows={2}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
      />
    )
  }

  return (
    <input
      type={inputType}
      className={className}
      value={draft}
      disabled={disabled || saving}
      placeholder="—"
      title={fieldTitle}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur()
        }
      }}
    />
  )
}

function isClosedStatus(value?: string | null): boolean {
  if (!value?.trim()) return false
  return value.trim().toLowerCase() === 'closed'
}

function showClosedStatus(metricFilter: MetricFilter): boolean {
  return metricFilter === 'completed' || metricFilter === 'launched'
}

function visibleBoardStatus(item: ChangeRequest, metricFilter: MetricFilter): string | null {
  const column = item.boardColumn?.trim()
  if (!column) return null
  if (isClosedStatus(column) && !showClosedStatus(metricFilter)) return null
  return column
}

function visibleWorkflowStatus(item: ChangeRequest, metricFilter: MetricFilter): string | null {
  const status = item.status?.trim()
  if (!status) return null
  if (isClosedStatus(status) && !showClosedStatus(metricFilter)) return null
  return status
}

function rowHasExpandDetails(item: ChangeRequest): boolean {
  if (isErrorRow(item)) {
    return hasPlannedDate(item)
  }
  const hasLinkedEnvironments =
    item.boardCode === DIGITAL_BOARD && (item.linkedEnvironments?.length ?? 0) > 0
  return Boolean(item.customerName?.trim() || hasPlannedDate(item) || hasLinkedEnvironments)
}

type MetricFilter = '' | 'without_errors' | 'in_progress' | 'launching_soon' | 'launched' | 'completed' | 'errors'

const METRIC_LABELS: Record<MetricFilter, string> = {
  '': 'Все задачи',
  without_errors: 'Задачи без ошибок',
  in_progress: 'В работе',
  launching_soon: 'Скоро запуск',
  launched: 'Запущено',
  completed: 'Завершенные',
  errors: 'Ошибки',
}

function zniTableRowsSummary(data: DashboardData | undefined): string {
  const total = data?.totalShown ?? 0
  const items = data?.items ?? []
  const zniItems = items.filter((item) => !isErrorRow(item))
  const withCustomer = zniItems.filter((item) => !item.missingCustomer).length
  const withoutCustomer = zniItems.filter((item) => item.missingCustomer).length
  const errors =
    data?.totalErrorsShown ?? items.filter((item) => isErrorRow(item)).length
  if (withoutCustomer === 0 && errors === 0) {
    return `Показано строк ${total}`
  }
  const parts = [`с заказчиком ${withCustomer}`]
  if (withoutCustomer > 0) {
    parts.push(`без заказчика ${withoutCustomer}`)
  }
  if (errors > 0) {
    parts.push(`ошибок ${errors}`)
  }
  return `Показано строк ${total} (${parts.join(', ')})`
}

function currentQuarterIsoRange(): { from: string; to: string } {
  const now = new Date()
  const year = now.getFullYear()
  const quarterStartMonth = Math.floor(now.getMonth() / 3) * 3
  const pad = (value: number) => String(value).padStart(2, '0')
  const lastDay = new Date(year, quarterStartMonth + 3, 0)
  return {
    from: `${year}-${pad(quarterStartMonth + 1)}-01`,
    to: `${year}-${pad(lastDay.getMonth() + 1)}-${pad(lastDay.getDate())}`,
  }
}

const QUARTER_FILTER_OPTIONS: ColumnMenuOption[] = [
  { value: '', label: 'Все кварталы' },
  { value: 'TBD', label: 'TBD' },
  { value: '__none__', label: 'Без квартала' },
]

const ECT_FILTER_OPTIONS: ColumnMenuOption[] = [
  { value: '', label: 'Все' },
  { value: 'yes', label: 'С бронью' },
  { value: 'no', label: 'Без брони' },
]

function isMetricFilter(value: string | undefined): value is MetricFilter {
  return (
    value === ''
    || value === 'without_errors'
    || value === 'in_progress'
    || value === 'launching_soon'
    || value === 'launched'
    || value === 'completed'
    || value === 'errors'
  )
}

type DashboardProps = {
  canSyncTfs?: boolean
  canManageOrg?: boolean
  canExportZni?: boolean
}

export default function Dashboard({
  canSyncTfs = false,
  canManageOrg = false,
  canExportZni = false,
}: DashboardProps) {
  const savedUi = loadDashboardUiState()
  const defaultQuarter = currentQuarterIsoRange()
  const [boards, setBoards] = useState<Board[]>([])
  const [boardCode, setBoardCode] = useState(savedUi.boardCode ?? ALL_BOARDS)
  const [search, setSearch] = useState(savedUi.search ?? '')
  const [sort, setSort] = useState(savedUi.sort ?? 'planned_date_upcoming')
  const [dateFrom, setDateFrom] = useState(savedUi.dateFrom ?? defaultQuarter.from)
  const [dateTo, setDateTo] = useState(savedUi.dateTo ?? defaultQuarter.to)
  const [statusFilter, setStatusFilter] = useState(savedUi.statusFilter ?? '')
  const [customerFilter, setCustomerFilter] = useState<string[]>(savedUi.customerFilter ?? [])
  const [quarterFilter, setQuarterFilter] = useState(savedUi.quarterFilter ?? '')
  const [ectReservationFilter, setEctReservationFilter] = useState(savedUi.ectReservationFilter ?? '')
  const [linkedEnvironmentFilter, setLinkedEnvironmentFilter] = useState(
    savedUi.linkedEnvironmentFilter ?? false,
  )
  const [tagGroupFilter, setTagGroupFilter] = useState<string[]>(savedUi.tagGroupFilter ?? [])
  const [metricFilter, setMetricFilter] = useState<MetricFilter>(
    isMetricFilter(savedUi.metricFilter) ? savedUi.metricFilter : '',
  )
  const prevBoardCodeRef = useRef<string | null>(null)
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)
  const [savingBusinessValueId, setSavingBusinessValueId] = useState<string | null>(null)
  const [savingExternalKey, setSavingExternalKey] = useState<string | null>(null)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set())
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [externalFieldsVisible, setExternalFieldsVisible] = useState(
    savedUi.externalFieldsVisible === true,
  )
  const [columnWidths, setColumnWidths] = useState<ZniColumnWidths>(
    () => (savedUi.columnWidths && typeof savedUi.columnWidths === 'object' ? savedUi.columnWidths : {}),
  )
  const [zniCategories, setZniCategories] = useState<ZniCategory[]>([])

  const loadZniCategories = useCallback(async () => {
    try {
      const data = await getJson<ZniCategory[]>('/api/zni/categories')
      setZniCategories(data)
    } catch (error) {
      notifyProblem('Не удалось загрузить категории ЗНИ', error)
    }
  }, [])

  const loadBoards = useCallback(async () => {
    const items = await getJson<Board[]>('/api/boards')
    setBoardDisplayLabels(items)
    setBoards(items)
    setBoardCode((current) => {
      const next = canonicalBoardCode(items, current)
      if (prevBoardCodeRef.current === current) {
        prevBoardCodeRef.current = next
      }
      return next
    })
  }, [])

  useEffect(() => {
    void loadBoards().catch((err) => notifyError(err, 'Ошибка загрузки досок'))
  }, [loadBoards])

  useEffect(() => {
    void loadZniCategories()
  }, [loadZniCategories])

  useEffect(() => {
    if (prevBoardCodeRef.current !== null && prevBoardCodeRef.current !== boardCode) {
      setStatusFilter('')
      setCustomerFilter([])
      setQuarterFilter('')
      setEctReservationFilter('')
      setLinkedEnvironmentFilter(false)
      setTagGroupFilter([])
      setMetricFilter('')
    }
    prevBoardCodeRef.current = boardCode
  }, [boardCode])

  useEffect(() => {
    saveDashboardUiState({
      boardCode,
      search,
      sort,
      dateFrom,
      dateTo,
      statusFilter,
      customerFilter,
      quarterFilter,
      ectReservationFilter,
      linkedEnvironmentFilter,
      tagGroupFilter,
      metricFilter,
      externalFieldsVisible,
      columnWidths,
    })
  }, [
    boardCode,
    search,
    sort,
    dateFrom,
    dateTo,
    statusFilter,
    customerFilter,
    quarterFilter,
    ectReservationFilter,
    linkedEnvironmentFilter,
    tagGroupFilter,
    metricFilter,
    externalFieldsVisible,
    columnWidths,
  ])

  const handleColumnResize = useCallback((key: ZniColumnKey, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [key]: width }))
  }, [])

  const colStyle = useCallback(
    (key: ZniColumnKey): { width?: number } | undefined => {
      const width = columnWidths[key]
      return width ? { width } : undefined
    },
    [columnWidths],
  )
  const dashboardParams = useCallback(() => {
    const params = new URLSearchParams({ board: boardCode, sort })
    if (search.trim()) params.set('search', search.trim())
    if (dateFrom) params.set('date_from', dateFrom)
    if (dateTo) params.set('date_to', dateTo)
    if (statusFilter) params.set('status', statusFilter)
    if (customerFilter.length) {
      for (const customer of customerFilter) {
        params.append('customer', customer)
      }
    }
    if (quarterFilter) params.set('quarter', quarterFilter)
    if (ectReservationFilter) params.set('ect_reservation', ectReservationFilter)
    if (boardCode === DIGITAL_BOARD && linkedEnvironmentFilter) {
      params.set('linked_environment', 'yes')
    }
    if (boardCode !== ALL_BOARDS) {
      for (const group of tagGroupFilter) {
        params.append('tag_group', group)
      }
    }
    if (metricFilter) params.set('metric', metricFilter)
    return params
  }, [
    boardCode,
    search,
    sort,
    dateFrom,
    dateTo,
    statusFilter,
    customerFilter,
    quarterFilter,
    ectReservationFilter,
    linkedEnvironmentFilter,
    tagGroupFilter,
    metricFilter,
  ])

  useEffect(() => {
    if (!exportMenuOpen) return
    const onPointer = (event: PointerEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) setExportMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [exportMenuOpen])

  const loadDashboard = useCallback(async () => {
    if (!boardCode) return
    setLoading(true)
    const params = dashboardParams()
    try {
      const payload = await getJson<DashboardData>(`/api/dashboard?${params}`)
      setData(payload)
    } catch (err) {
      notifyError(err, 'Ошибка загрузки')
    } finally {
      setLoading(false)
    }
  }, [
    boardCode,
    search,
    sort,
    dateFrom,
    dateTo,
    statusFilter,
    customerFilter,
    quarterFilter,
    ectReservationFilter,
    linkedEnvironmentFilter,
    tagGroupFilter,
    metricFilter,
    dashboardParams,
  ])

  const toggleTagGroupFilter = (key: string) => {
    setTagGroupFilter((current) =>
      current.includes(key) ? current.filter((value) => value !== key) : [...current, key],
    )
  }

  const toggleCustomerFilter = (value: string) => {
    setCustomerFilter((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    )
  }

  const customerFilterLabel = (): string => {
    if (!customerFilter.length) return 'Все заказчики'
    if (customerFilter.length === 1) {
      return customerFilter[0] === CUSTOMER_NONE ? 'Не указан' : customerFilter[0]
    }
    return `Выбрано: ${customerFilter.length}`
  }

  const tagGroupFilterLabel = (): string => {
    if (!tagGroupFilter.length) return 'Все области'
    const groups = data?.availableTagGroups ?? []
    return tagGroupFilter
      .map((key) => groups.find((group) => group.key === key)?.label ?? key)
      .join(', ')
  }

  const toggleMetricFilter = (value: MetricFilter) => {
    setMetricFilter((current) => (current === value ? '' : value))
  }

  const toggleExpanded = (key: string) => {
    setExpandedKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  const handleExpandKeyDown = (event: KeyboardEvent<HTMLButtonElement>, key: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      toggleExpanded(key)
    }
  }

  useEffect(() => {
    void loadDashboard()
  }, [loadDashboard])

  const waitForSync = useCallback(async (targetBoard: string, onProgress?: (message: string) => void) => {
    const params = `?board=${encodeURIComponent(targetBoard)}`
    const response = await apiFetch(`/api/sync${params}`, { method: 'POST' })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(text || 'Ошибка синхронизации')
    }
    const sync = (await response.json()) as { id: number }
    for (;;) {
      const status = await getJson<{
        status: string
        errorMessage?: string | null
        progressMessage?: string | null
      }>(`/api/sync/${sync.id}`)
      if (status.progressMessage) {
        onProgress?.(status.progressMessage)
      }
      if (status.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        continue
      }
      if (status.status === 'failed') {
        throw new Error(status.errorMessage || 'Синхронизация не удалась')
      }
      return
    }
  }, [])

  const downloadExport = useCallback(async (
    scope: 'filters' | 'overdue' | 'all',
    fallbackName: string,
  ) => {
    const params = scope === 'filters' ? dashboardParams() : new URLSearchParams()
    params.set('export_scope', scope)
    const response = await apiFetch(`/api/export?${params}`)
    if (!response.ok) {
      throw new Error(await readApiError(response))
    }
    const blob = await response.blob()
    const file = new Blob([blob], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const disposition = response.headers.get('Content-Disposition') ?? ''
    const match = disposition.match(/filename="([^"]+)"/)
    const filename = match?.[1] ?? fallbackName
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
  }, [dashboardParams])

  const handleSync = async () => {
    if (!canSyncTfs) return
    setSyncing(true)
    const toastId = notifyLoading('Старт…', 'dashboard-sync')
    try {
      await waitForSync(boardCode, (message) => updateLoading(message, toastId))
      notifySuccess('Синхронизация завершена', toastId)
      await Promise.all([loadBoards(), loadDashboard()])
    } catch (err) {
      notifyError(err, 'Ошибка синхронизации', toastId)
    } finally {
      setSyncing(false)
    }
  }

  const handleExport = async (scope: 'filters' | 'overdue' | 'all') => {
    if (!canExportZni) return
    setExportMenuOpen(false)
    setExporting(true)
    const toastId = notifyLoading('Подготовка выгрузки…', 'dashboard-export')
    try {
      const fallbackName =
        scope === 'overdue'
          ? 'zni-report-overdue.xlsx'
          : scope === 'all'
            ? 'zni-report-all.xlsx'
            : 'zni-report.xlsx'
      updateLoading('Формирование Excel…', toastId)
      await downloadExport(scope, fallbackName)
      notifySuccess('Отчёт выгружен', toastId)
    } catch (err) {
      notifyError(err, 'Ошибка выгрузки', toastId)
    } finally {
      setExporting(false)
    }
  }

  const quarterFilterOptions = (): ColumnMenuOption[] => {
    const quarters = (data?.availableQuarters ?? [])
      .filter((quarter) => quarter.key !== 'TBD')
      .map((quarter) => ({ value: quarter.key, label: quarter.label }))
    return [...QUARTER_FILTER_OPTIONS.slice(0, 1), ...quarters, ...QUARTER_FILTER_OPTIONS.slice(1)]
  }

  const saveBusinessValue = async (item: ChangeRequest, rawValue: string) => {
    const trimmed = rawValue.trim()
    const parsed = trimmed === '' ? null : Number.parseInt(trimmed, 10)
    if (trimmed !== '' && (!Number.isFinite(parsed) || parsed! < 1)) {
      notifyWarning('Ценность для бизнеса — целое число от 1')
      return
    }
    if (parsed === item.businessValue) return

    setSavingBusinessValueId(item.number)
    try {
      const response = await apiFetch(`/api/tasks/${encodeURIComponent(item.number)}/business-value`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: parsed }),
      })
      if (!response.ok) {
        const text = await response.text()
        throw new Error(text || 'Не удалось сохранить ценность для бизнеса')
      }
      const updated = (await response.json()) as ChangeRequest
      setData((current) => {
        if (!current) return current
        return {
          ...current,
          items: current.items.map((row) =>
            row.number === updated.number ? { ...row, businessValue: updated.businessValue } : row,
          ),
        }
      })
    } catch (err) {
      notifyProblem(err, 'Ошибка сохранения')
    } finally {
      setSavingBusinessValueId(null)
    }
  }

  const saveEctAcceptance = async (
    item: ChangeRequest,
    next: boolean | null,
    clearManual = false,
  ) => {
    if (isErrorRow(item)) return
    const current = item.ectAcceptance === true
    if (!clearManual && next === current && item.ectAcceptanceManual) return
    if (!clearManual && next === current && !item.ectAcceptanceManual) {
      /* first manual save of the same value still marks as manual */
    }
    const saveKey = `${item.number}:ectAcceptance`
    setSavingExternalKey(saveKey)
    try {
      const body = clearManual
        ? { clearManual: true, ectAcceptance: null }
        : { ectAcceptance: next === true }
      const response = await apiFetch(`/api/tasks/${encodeURIComponent(item.number)}/ect-acceptance`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        const text = await response.text()
        throw new Error(text || 'Не удалось сохранить Приемка ЕЦТ')
      }
      const updated = (await response.json()) as ChangeRequest
      setData((currentData) => {
        if (!currentData) return currentData
        return {
          ...currentData,
          items: currentData.items.map((row) =>
            row.number === updated.number
              ? {
                  ...row,
                  ectAcceptance: updated.ectAcceptance === true,
                  ectAcceptanceManual: updated.ectAcceptanceManual === true,
                  ectAcceptanceTfs: updated.ectAcceptanceTfs === true,
                }
              : row,
          ),
        }
      })
    } catch (err) {
      notifyProblem(err, 'Ошибка сохранения')
    } finally {
      setSavingExternalKey(null)
    }
  }

  const saveExternalField = async (item: ChangeRequest, field: ExternalFieldKey, rawValue: string) => {
    if (field === 'actualPeriod' && !canManageOrg) {
      notifyWarning('Поле «Фактическая дата месяц/квартал» может редактировать только администратор')
      return
    }
    const trimmed = rawValue.trim()
    const current = externalFieldValue(item, field)
    if (trimmed === current) return

    const body: Record<string, string | number | null> =
      field === 'categoryId'
        ? { categoryId: trimmed === '' ? null : Number(trimmed) }
        : { [field]: trimmed === '' ? null : trimmed }
    const saveKey = `${item.number}:${field}`
    setSavingExternalKey(saveKey)
    try {
      const response = await apiFetch(`/api/tasks/${encodeURIComponent(item.number)}/external-data`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        const text = await response.text()
        throw new Error(text || 'Не удалось сохранить внешние данные ЗНИ')
      }
      const updated = (await response.json()) as ChangeRequest
      setData((currentData) => {
        if (!currentData) return currentData
        return {
          ...currentData,
          items: currentData.items.map((row) =>
            row.number === updated.number
              ? {
                  ...row,
                  externalPriority: updated.externalPriority,
                  externalCommercialEffect: updated.externalCommercialEffect,
                  externalActualPeriod: updated.externalActualPeriod,
                  externalDesiredDate: updated.externalDesiredDate,
                  externalComment: updated.externalComment,
                  externalPlanQuarter: updated.externalPlanQuarter,
                  planOverdue: updated.planOverdue,
                  closedAt: updated.closedAt,
                  externalCategoryId: updated.externalCategoryId,
                  externalCategoryName: updated.externalCategoryName,
                }
              : row,
          ),
        }
      })
    } catch (err) {
      notifyProblem(err, 'Ошибка сохранения')
    } finally {
      setSavingExternalKey(null)
    }
  }

  const selectedBoard = boards.find(
    (b) => b.code === boardCode || (b.memberCodes ?? []).includes(boardCode),
  )
  const boardLabel = selectedBoard?.displayName || boardNameLabel(null, boardCode) || boardCode
  const periodEditableStatuses = actualPeriodEditableStatuses(data)
  const periodEditableHint = periodEditableStatuses.length
    ? `Редактирование доступно администратору в статусах: ${periodEditableStatuses.join(', ')}`
    : 'Редактирование фактической даты недоступно'
  const actualPeriodAdminHint = 'Поле «Фактическая дата месяц/квартал» может редактировать только администратор'
  const externalFieldsReadOnly = syncing || exporting
  const activeFilterCount = [
    search.trim(),
    dateFrom !== defaultQuarter.from ? dateFrom : '',
    dateTo !== defaultQuarter.to ? dateTo : '',
    statusFilter,
    customerFilter.length ? 'customers' : '',
    quarterFilter,
    ectReservationFilter,
    linkedEnvironmentFilter ? 'linked' : '',
    tagGroupFilter.length ? 'tags' : '',
  ].filter(Boolean).length

  return (
    <div className="app">
      <section className="board-filter-bar">
        <div className="board-filter">
          <span className="board-filter-label">Доска</span>
          <div className="board-filter-buttons" role="group" aria-label="Доска">
            {boards.map((board) => (
              <button
                key={board.code}
                type="button"
                className={`board-filter-btn${
                  boardCode === board.code || (board.memberCodes ?? []).includes(boardCode)
                    ? ' board-filter-btn-active'
                    : ''
                }`}
                onClick={() => setBoardCode(board.code)}
              >
                {board.displayName}
              </button>
            ))}
          </div>
        </div>
      </section>

      <header className={`toolbar${filtersOpen ? ' toolbar-filters-open' : ''}`}>
        <button
          type="button"
          className="dashboard-filters-toggle btn-secondary"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((current) => !current)}
        >
          {filtersOpen ? 'Скрыть фильтры' : 'Фильтры'}
          {activeFilterCount > 0 ? (
            <span className="dashboard-filters-badge" aria-label={`Активных фильтров: ${activeFilterCount}`}>
              {activeFilterCount}
            </span>
          ) : null}
        </button>

        <div className="toolbar-left">
          <label className="search-wrap">
            <input
              type="search"
              placeholder="Поиск"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>

          <label className="date-wrap">
            <span>Дата начала</span>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </label>

          <label className="date-wrap">
            <span>Дата конца</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </label>

          <label className="select-wrap">
            <span>Статус доски</span>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">Все статусы</option>
              {(data?.availableStatuses ?? []).map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>

          <CustomerFilter
            customers={data?.availableCustomers ?? []}
            selected={customerFilter}
            label={customerFilterLabel()}
            onToggle={toggleCustomerFilter}
            onClear={() => setCustomerFilter([])}
          />

          {(data?.availableTagGroups?.length ?? 0) > 0 && (
            <TagGroupFilter
              groups={data?.availableTagGroups ?? []}
              selected={tagGroupFilter}
              label={tagGroupFilterLabel()}
              onToggle={toggleTagGroupFilter}
            />
          )}

          {boardCode === DIGITAL_BOARD ? (
            <button
              type="button"
              className={`linked-env-filter-btn${linkedEnvironmentFilter ? ' linked-env-filter-btn-active' : ''}`}
              aria-pressed={linkedEnvironmentFilter}
              title="Показать только ЗНИ со связью CRM, Bercut или ESB"
              onClick={() => setLinkedEnvironmentFilter((current) => !current)}
            >
              Требует доп. доработок
            </button>
          ) : null}

        </div>

        <div className="toolbar-right">
          <button
            type="button"
            className="btn-secondary dashboard-external-fields-toggle"
            aria-pressed={externalFieldsVisible}
            title={
              externalFieldsVisible
                ? 'Скрыть дополнительные поля ЗНИ'
                : 'Показать дополнительные поля ЗНИ'
            }
            onClick={() => setExternalFieldsVisible((current) => !current)}
          >
            {externalFieldsVisible ? 'Скрыть доп. поля' : 'Показать доп. поля'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleSync}
            disabled={syncing || exporting || !canSyncTfs}
            title={canSyncTfs ? undefined : 'Только администратор может обновлять данные из TFS'}
          >
            {syncing ? 'Синхронизация…' : 'Обновить из TFS'}
          </button>
          <div className="zni-export-menu" ref={exportMenuRef}>
            <button
              type="button"
              className="btn-primary"
              aria-expanded={exportMenuOpen}
              onClick={() => {
                if (!canExportZni) return
                setExportMenuOpen((open) => !open)
              }}
              disabled={syncing || exporting || !canExportZni}
              title={
                canExportZni
                  ? undefined
                  : 'Нет разрешения на выгрузку ЗНИ. Выдаётся в карточке сотрудника.'
              }
            >
              {exporting ? 'Выгрузка…' : 'Выгрузить'}
            </button>
            {exportMenuOpen && canExportZni ? (
              <div className="zni-export-menu-panel" role="menu">
                <button
                  type="button"
                  className="btn-secondary"
                  role="menuitem"
                  onClick={() => handleExport('overdue')}
                >
                  Просрочка
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  role="menuitem"
                  onClick={() => handleExport('filters')}
                >
                  По фильтрам страницы
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  role="menuitem"
                  onClick={() => handleExport('all')}
                >
                  Все ЗНИ
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <section className="metrics">
        <button
          type="button"
          className={`metric-card metric-total${metricFilter === '' ? ' metric-card-active' : ''}`}
          onClick={() => toggleMetricFilter('')}
        >
          <span className="metric-label">Всего задач</span>
          <strong className="metric-value">{data?.metrics.totalTasks ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={`metric-card metric-clean${metricFilter === 'without_errors' ? ' metric-card-active' : ''}`}
          onClick={() => toggleMetricFilter('without_errors')}
        >
          <span className="metric-label">Задачи без ошибок</span>
          <strong className="metric-value">{data?.metrics.tasksWithoutErrors ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={`metric-card metric-in-progress${metricFilter === 'in_progress' ? ' metric-card-active' : ''}`}
          onClick={() => toggleMetricFilter('in_progress')}
        >
          <span className="metric-label">В работе</span>
          <strong className="metric-value">{data?.metrics.inProgress ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={`metric-card metric-soon${metricFilter === 'launching_soon' ? ' metric-card-active' : ''}`}
          onClick={() => toggleMetricFilter('launching_soon')}
        >
          <span className="metric-label">Скоро запуск</span>
          <strong className="metric-value">{data?.metrics.launchingSoon ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={`metric-card metric-launched${metricFilter === 'launched' ? ' metric-card-active' : ''}`}
          onClick={() => toggleMetricFilter('launched')}
        >
          <span className="metric-label">Запущено</span>
          <strong className="metric-value">{data?.metrics.launched ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={`metric-card metric-completed${metricFilter === 'completed' ? ' metric-card-active' : ''}`}
          onClick={() => toggleMetricFilter('completed')}
        >
          <span className="metric-label">Завершенные</span>
          <strong className="metric-value">{data?.metrics.completed ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={`metric-card metric-errors${metricFilter === 'errors' ? ' metric-card-active' : ''}`}
          onClick={() => toggleMetricFilter('errors')}
        >
          <span className="metric-label">Ошибки</span>
          <strong className="metric-value">{data?.metrics.errorsCount ?? '—'}</strong>
        </button>
      </section>

      <section className="table-section">
        <p className="table-meta">
          {zniTableRowsSummary(data)}
          {metricFilter ? ` · фильтр: ${METRIC_LABELS[metricFilter]}` : ''}
          {linkedEnvironmentFilter && boardCode === DIGITAL_BOARD ? ' · требует доп. доработок' : ''}
          {tagGroupFilter.length ? ` · область: ${tagGroupFilterLabel()}` : ''}
          {boardLabel ? ` · ${boardLabel}` : ''}
          {loading ? ' · загрузка…' : ''}
        </p>
        <div className="table">
          <div className="table-scroll">
            <table
              className={`zni-table${data?.allBoards ? ' zni-table-all' : ''}${externalFieldsVisible ? ' zni-table-external' : ''}`}
            >
              <colgroup>
                <col className="col-expand" style={colStyle('expand')} />
                <col className="col-id" style={colStyle('id')} />
                {data?.allBoards && <col className="col-board" style={colStyle('board')} />}
                <col className="col-title" style={colStyle('title')} />
                <col className="col-goal" style={colStyle('goal')} />
                <col className="col-business-value" style={colStyle('businessValue')} />
                <col className="col-status" style={colStyle('status')} />
                <col className="col-quarter" style={colStyle('quarter')} />
                <col className="col-reservation" style={colStyle('reservation')} />
                <col className="col-acceptance" style={colStyle('acceptance')} />
                {externalFieldsVisible ? (
                  <>
                    <col className="col-external-priority" style={colStyle('externalPriority')} />
                    <col className="col-external-category" style={colStyle('externalCategory')} />
                    <col className="col-external-plan" style={colStyle('externalPlan')} />
                    <col className="col-external-effect" style={colStyle('externalEffect')} />
                    <col className="col-external-actual" style={colStyle('externalActual')} />
                    <col className="col-external-desired-date" style={colStyle('externalDesired')} />
                    <col className="col-external-comment" style={colStyle('externalComment')} />
                  </>
                ) : null}
              </colgroup>
              <thead>
                <tr>
                  <PlainColumnHeader
                    label=""
                    columnKey="expand"
                    columnWidth={columnWidths.expand}
                    onColumnResize={handleColumnResize}
                  />
                  <ColumnHeader
                    label="Номер ЗНИ"
                    columnKey="id"
                    columnWidth={columnWidths.id}
                    onColumnResize={handleColumnResize}
                    sort={sort}
                    onSortChange={setSort}
                    sortOptions={[
                      { value: 'id_desc', label: 'От большего к меньшему' },
                      { value: 'id_asc', label: 'От меньшего к большему' },
                    ]}
                  />
                  {data?.allBoards && (
                    <PlainColumnHeader
                      label="Доска"
                      columnKey="board"
                      columnWidth={columnWidths.board}
                      onColumnResize={handleColumnResize}
                    />
                  )}
                  <ColumnHeader
                    label="ЗНИ"
                    columnKey="title"
                    columnWidth={columnWidths.title}
                    onColumnResize={handleColumnResize}
                    sort={sort}
                    onSortChange={setSort}
                    sortOptions={[
                      { value: 'title_asc', label: 'А → Я' },
                      { value: 'title_desc', label: 'Я → А' },
                    ]}
                  />
                  <PlainColumnHeader
                    label="Цель и бизнес-смысл доработки"
                    columnKey="goal"
                    columnWidth={columnWidths.goal}
                    onColumnResize={handleColumnResize}
                  />
                  <ColumnHeader
                    label="Ценность для бизнеса"
                    columnKey="businessValue"
                    columnWidth={columnWidths.businessValue}
                    onColumnResize={handleColumnResize}
                    sort={sort}
                    onSortChange={setSort}
                    sortOptions={[
                      { value: 'business_value_asc', label: '1 → больше, пустые в конце' },
                      { value: 'business_value_desc', label: 'Пустые в начале, больше → меньше' },
                    ]}
                  />
                  <PlainColumnHeader
                    label="Статус"
                    columnKey="status"
                    columnWidth={columnWidths.status}
                    onColumnResize={handleColumnResize}
                  />
                  <ColumnHeader
                    label="План квартала"
                    columnKey="quarter"
                    columnWidth={columnWidths.quarter}
                    onColumnResize={handleColumnResize}
                    filterOptions={quarterFilterOptions()}
                    filterValue={quarterFilter}
                    onFilterChange={setQuarterFilter}
                  />
                  <ColumnHeader
                    label="Бронь ЕЦТ"
                    columnKey="reservation"
                    columnWidth={columnWidths.reservation}
                    onColumnResize={handleColumnResize}
                    filterOptions={ECT_FILTER_OPTIONS}
                    filterValue={ectReservationFilter}
                    onFilterChange={setEctReservationFilter}
                  />
                  <PlainColumnHeader
                    label="Приемка ЕЦТ"
                    title="Связь с типом «Приемка ЕЦТ» в TFS. Ручное изменение подсвечивается; синк TFS не затирает ручное значение."
                    columnKey="acceptance"
                    columnWidth={columnWidths.acceptance}
                    onColumnResize={handleColumnResize}
                  />
                  {externalFieldsVisible ? (
                    <>
                      <PlainColumnHeader
                        label="Приоритет"
                        columnKey="externalPriority"
                        columnWidth={columnWidths.externalPriority}
                        onColumnResize={handleColumnResize}
                      />
                      <PlainColumnHeader
                        label="Категория"
                        columnKey="externalCategory"
                        columnWidth={columnWidths.externalCategory}
                        onColumnResize={handleColumnResize}
                      />
                      <PlainColumnHeader
                        label="Заявленный квартал"
                        columnKey="externalPlan"
                        columnWidth={columnWidths.externalPlan}
                        onColumnResize={handleColumnResize}
                      />
                      <PlainColumnHeader
                        label="Коммерческий эффект"
                        columnKey="externalEffect"
                        columnWidth={columnWidths.externalEffect}
                        onColumnResize={handleColumnResize}
                      />
                      <PlainColumnHeader
                        label="Фактическая дата месяц/квартал"
                        title={periodEditableHint}
                        columnKey="externalActual"
                        columnWidth={columnWidths.externalActual}
                        onColumnResize={handleColumnResize}
                      />
                      <PlainColumnHeader
                        label="Желаемая дата"
                        columnKey="externalDesired"
                        columnWidth={columnWidths.externalDesired}
                        onColumnResize={handleColumnResize}
                      />
                      <PlainColumnHeader
                        label="Комментарий"
                        columnKey="externalComment"
                        columnWidth={columnWidths.externalComment}
                        onColumnResize={handleColumnResize}
                      />
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {data?.items.flatMap((item) => {
                  const key = itemRowKey(item)
                  const expanded = expandedKeys.has(key)
                  const hasDetails = rowHasExpandDetails(item)
                  const boardStatus = visibleBoardStatus(item, metricFilter)
                  const workflowStatus = visibleWorkflowStatus(item, metricFilter)
                  const customerParts = customerNameParts(item.customerName)
                  const colCount = tableColumnCount(Boolean(data.allBoards), externalFieldsVisible)
                  const rows = [
                    <tr
                      key={key}
                      className={[
                        expanded ? 'zni-table-row-expanded' : '',
                        isErrorRow(item) ? 'zni-table-row-error' : '',
                        item.missingCustomer ? 'zni-table-row-no-customer' : '',
                        item.planOverdue ? 'zni-table-row-overdue' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined}
                      title={
                        item.planOverdue
                          ? 'Заявленный квартал прошёл, ЗНИ не закрыта'
                          : item.missingCustomer
                            ? 'Не указан заказчик (Заказчик ЗНИ / Logrocon.PO)'
                            : undefined
                      }
                    >
                      <td className="cell-expand">
                        {hasDetails ? (
                          <button
                            type="button"
                            className="row-expand-btn"
                            aria-expanded={expanded}
                            aria-label={
                              expanded
                                ? 'Скрыть детали'
                                : 'Показать детали'
                            }
                            onClick={() => toggleExpanded(key)}
                            onKeyDown={(event) => handleExpandKeyDown(event, key)}
                          >
                            {expanded ? '▼' : '▶'}
                          </button>
                        ) : null}
                      </td>
                      <td className="cell-number">
                        {item.url ? (
                          <a className="zni-link" href={item.url} target="_blank" rel="noreferrer">
                            {item.number}
                          </a>
                        ) : (
                          item.number
                        )}
                      </td>
                      {data.allBoards && (
                        <td className="cell-board">{boardNameLabel(item.boardName, item.boardCode)}</td>
                      )}
                      <td className="cell-title" title={item.title}>
                        {isErrorRow(item) ? (
                          <span className="row-type-error">
                            <span className="row-type-badge">Ошибка</span>
                            {item.title}
                          </span>
                        ) : (
                          item.title
                        )}
                      </td>
                      <td className="cell-business-goal">
                        {!isErrorRow(item) && item.businessGoal?.trim() ? (
                          <BusinessGoalText text={item.businessGoal} className="cell-business-goal-text" />
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="cell-business-value">
                        {!isErrorRow(item) ? (
                          <BusinessValueEditor
                            item={item}
                            disabled={syncing || exporting}
                            saving={savingBusinessValueId === item.number}
                            onSave={saveBusinessValue}
                          />
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="cell-status">
                        <div className="status-stack">
                          <span className="status-board">
                            {boardStatus || workflowStatus || '—'}
                          </span>
                          <span
                            className={`status-workflow${boardStatus && workflowStatus && boardStatus !== workflowStatus ? '' : ' status-workflow-empty'}`}
                          >
                            {boardStatus && workflowStatus && boardStatus !== workflowStatus
                              ? workflowStatus
                              : '\u00a0'}
                          </span>
                        </div>
                      </td>
                      <td className="cell-quarter">{item.planQuarter || '—'}</td>
                      <td
                        className={`cell-reservation${item.ectResourceReservation ? ' cell-reservation-yes' : ' cell-reservation-no'}`}
                      >
                        {formatEctReservation(item.ectResourceReservation)}
                      </td>
                      <td className="cell-acceptance">
                        {!isErrorRow(item) ? (
                          <EctAcceptanceField
                            itemNumber={item.number}
                            value={item.ectAcceptance === true}
                            manual={item.ectAcceptanceManual === true}
                            tfsValue={item.ectAcceptanceTfs === true}
                            saving={savingExternalKey === `${item.number}:ectAcceptance`}
                            onChange={(next) => void saveEctAcceptance(item, next)}
                            onReset={() => void saveEctAcceptance(item, null, true)}
                          />
                        ) : (
                          '—'
                        )}
                      </td>
                      {externalFieldsVisible ? (
                        <>
                          <td className="cell-business-value">
                            {!isErrorRow(item) ? (
                              <ExternalFieldEditor
                                item={item}
                                field="priority"
                                disabled={externalFieldsReadOnly}
                                saving={savingExternalKey === `${item.number}:priority`}
                                onSave={saveExternalField}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="cell-business-value">
                            {!isErrorRow(item) ? (
                              <CategorySelect
                                item={item}
                                categories={zniCategories}
                                disabled={externalFieldsReadOnly}
                                saving={savingExternalKey === `${item.number}:categoryId`}
                                onSave={saveExternalField}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="cell-business-value">
                            {!isErrorRow(item) ? (
                              <PlanQuarterSelect
                                item={item}
                                disabled={externalFieldsReadOnly}
                                saving={savingExternalKey === `${item.number}:planQuarter`}
                                onSave={saveExternalField}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="cell-business-value">
                            {!isErrorRow(item) ? (
                              <ExternalFieldEditor
                                item={item}
                                field="commercialEffect"
                                disabled={externalFieldsReadOnly}
                                saving={savingExternalKey === `${item.number}:commercialEffect`}
                                onSave={saveExternalField}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="cell-business-value">
                            {!isErrorRow(item) ? (
                              <ExternalFieldEditor
                                item={item}
                                field="actualPeriod"
                                disabled={
                                  externalFieldsReadOnly ||
                                  !canManageOrg ||
                                  !isActualPeriodEditable(item, periodEditableStatuses)
                                }
                                title={
                                  item.actualPeriodFromClosed
                                    ? 'Из даты перехода в Closed (можно изменить вручную при доступном статусе)'
                                    : item.actualPeriodFromPilot
                                      ? 'Из даты перехода в Pilot (можно изменить вручную при доступном статусе)'
                                      : !canManageOrg
                                        ? actualPeriodAdminHint
                                        : isActualPeriodEditable(item, periodEditableStatuses)
                                          ? undefined
                                          : periodEditableHint
                                }
                                derived={Boolean(
                                  item.actualPeriodFromPilot || item.actualPeriodFromClosed,
                                )}
                                derivedHint={
                                  item.actualPeriodFromClosed
                                    ? 'Из даты перехода в Closed'
                                    : 'Из даты перехода в Pilot'
                                }
                                saving={savingExternalKey === `${item.number}:actualPeriod`}
                                onSave={saveExternalField}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="cell-business-value">
                            {!isErrorRow(item) ? (
                              <ExternalFieldEditor
                                item={item}
                                field="desiredDate"
                                inputType="date"
                                disabled={externalFieldsReadOnly}
                                derived={Boolean(item.desiredDateFromPlan)}
                                derivedHint="Подставлена плановая дата"
                                overdue={isDesiredDateOverdue(item)}
                                title={
                                  isDesiredDateOverdue(item)
                                    ? 'Желаемая дата раньше текущей'
                                    : item.desiredDateFromPlan
                                      ? 'Подставлена плановая дата (можно изменить)'
                                      : undefined
                                }
                                saving={savingExternalKey === `${item.number}:desiredDate`}
                                onSave={saveExternalField}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="cell-business-value">
                            {!isErrorRow(item) ? (
                              <ExternalFieldEditor
                                item={item}
                                field="comment"
                                disabled={externalFieldsReadOnly}
                                saving={savingExternalKey === `${item.number}:comment`}
                                onSave={saveExternalField}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                        </>
                      ) : null}
                    </tr>,
                  ]
                  if (expanded && hasDetails) {
                    rows.push(
                      <tr key={`${key}-details`} className="zni-table-detail-row">
                        <td colSpan={colCount}>
                          <div className="zni-detail-panel zni-detail-panel-compact">
                            <div className="zni-detail-field">
                              <div className="zni-detail-label">Заказчик</div>
                              <div className="zni-detail-value">
                                {customerParts.length > 0 ? (
                                  <span className="customer-name-stack">
                                    {customerParts.map((part, index) => (
                                      <span key={index} className="customer-name-line">{part}</span>
                                    ))}
                                  </span>
                                ) : (
                                  <span className="zni-missing-customer">Не указан</span>
                                )}
                              </div>
                            </div>
                            <div className="zni-detail-field">
                              <div className="zni-detail-label">План. дата</div>
                              <div className="zni-detail-value cell-date">{formatPlannedDate(item)}</div>
                            </div>
                            {item.boardCode === DIGITAL_BOARD && (item.linkedEnvironments?.length ?? 0) > 0 ? (
                              <div className="zni-detail-field zni-detail-field-wide">
                                <div className="zni-detail-label">Окружения</div>
                                <div className="zni-detail-value">
                                  <ul className="zni-linked-environments">
                                    {item.linkedEnvironments!.map((env) => (
                                      <li key={`${env.key}-${env.zniId}`}>
                                        <span className="zni-linked-environment-label">{env.label}:</span>{' '}
                                        {env.url ? (
                                          <a className="zni-link" href={env.url} target="_blank" rel="noreferrer">
                                            {env.zniId}
                                          </a>
                                        ) : (
                                          env.zniId
                                        )}
                                        {' — '}
                                        {formatLinkedEnvironmentStatus(env)}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </td>
                      </tr>,
                    )
                  }
                  return rows
                })}
              </tbody>
            </table>
            {!loading && data?.items.length === 0 && (
              <div className="table-empty">Нет данных. Нажмите «Обновить из TFS» для загрузки.</div>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
