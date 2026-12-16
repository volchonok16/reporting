from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field


class TfsAuthIn(BaseModel):
    baseUrl: str = Field(default="https://tfs.t2.ru/tfs/Main")
    project: str = Field(default="Tele2")
    projectId: str | None = None
    pat: str | None = None
    username: str | None = None
    password: str | None = None


class PasswordResetRequestIn(BaseModel):
    email: str


class PasswordResetVerifyIn(BaseModel):
    email: str
    code: str


class PasswordResetConfirmIn(BaseModel):
    email: str
    code: str
    newLogin: str
    newPassword: str
    newPasswordRepeat: str


class PasswordResetOut(BaseModel):
    message: str


class AuthLoginOut(BaseModel):
    sessionId: str
    authMode: str | None = None
    username: str | None = None
    appRole: Literal["full", "roadmap"] = "full"


class AuthDefaultsOut(BaseModel):
    baseUrl: str
    project: str
    projectId: str | None = None
    maintenanceEnabled: bool = False
    maintenanceMessage: str = ""


class VoiceSsoTokenOut(BaseModel):
    token: str
    expiresIn: int = 120


class TfsAuthStatusOut(BaseModel):
    authenticated: bool
    baseUrl: str | None = None
    project: str | None = None
    authMode: str | None = None
    username: str | None = None
    appRole: Literal["full", "roadmap"] = "full"
    canSyncTfs: bool = False
    canManageOrg: bool = False
    canExportZni: bool = False
    isSuperAdmin: bool = False
    canUnlockProductStatus: bool = False
    unlockableOfficeGids: list[str] = Field(default_factory=list)
    voiceOnly: bool = False
    otherUser: bool = False
    pageAccessRestricted: bool = False
    planningAccess: bool = False
    allowedPageKeys: list[str] = Field(default_factory=list)
    orgUserId: int | None = None
    orgEmployeeId: int | None = None
    orgEmployeeName: str | None = None
    orgEmployeePhotoUrl: str | None = None
    mustChangePassword: bool = False
    maintenanceEnabled: bool = False
    maintenanceMessage: str = ""
    maintenanceBlocked: bool = False


class MaintenanceOut(BaseModel):
    enabled: bool
    message: str
    allowAdmin: bool
    updatedAt: datetime | None = None
    updatedByOrgUserId: int | None = None
    sessionCount: int = 0


class MaintenanceUpdateIn(BaseModel):
    enabled: bool | None = None
    message: str | None = None
    allowAdmin: bool | None = None
    revokeOtherSessions: bool = False


class RevokeSessionsOut(BaseModel):
    revoked: int
    keptCurrent: bool = False


class BoardOut(BaseModel):
    code: str
    name: str
    displayName: str
    project: str
    memberCodes: list[str] = []


class LinkedErrorOut(BaseModel):
    id: str
    title: str
    status: str | None = None
    url: str | None = None


class LinkedProductOut(BaseModel):
    id: str
    title: str
    url: str | None = None


class LinkedEnvironmentOut(BaseModel):
    key: str
    label: str
    zniId: str
    status: str | None = None
    boardColumn: str | None = None
    url: str | None = None


class QuarterOptionOut(BaseModel):
    key: str
    label: str


class TagFilterGroupOut(BaseModel):
    key: str
    label: str
    tags: list[str]
    subsectionPrefixes: list[str] = Field(default_factory=list)


class ChangeRequestOut(BaseModel):
    id: str
    number: str
    rowType: str = "change_request"
    title: str
    url: str | None = None
    status: str | None = None
    boardColumn: str | None = None
    startDate: date | None = None
    releaseDate: date | None = None
    plannedDate: date | None = None
    plannedLabel: str | None = None
    planQuarter: str | None = None
    plannedRelease: str | None = None
    createdAt: datetime | None = None
    boardCode: str | None = None
    boardName: str | None = None
    customerName: str | None = None
    product: LinkedProductOut | None = None
    businessGoal: str | None = None
    businessValue: int | None = None
    roadmapPriority: Literal["red", "yellow", "green"] | None = None
    roadmapComment: str | None = None
    ectResourceReservation: bool = False
    ectAcceptance: str | None = None
    ectAcceptanceManual: bool = False
    ectAcceptanceTfs: str | None = None
    hasUc: bool = False
    linkedEnvironments: list[LinkedEnvironmentOut] = Field(default_factory=list)
    errors: list[LinkedErrorOut] = Field(default_factory=list)
    externalPriority: str | None = None
    externalCommercialEffect: str | None = None
    externalActualPeriod: str | None = None
    externalDesiredDate: date | None = None
    externalComment: str | None = None
    externalPlanQuarter: str | None = None
    closedAt: date | None = None
    planOverdue: bool = False
    externalCategoryId: int | None = None
    externalCategoryName: str | None = None
    pilotEnteredAt: date | None = None
    missingCustomer: bool = False
    desiredDateFromPlan: bool = False
    actualPeriodFromPilot: bool = False
    actualPeriodFromClosed: bool = False


class DashboardMetricsOut(BaseModel):
    totalTasks: int
    tasksWithoutErrors: int = 0
    inProgress: int
    launchingSoon: int
    launched: int
    completed: int
    errorsCount: int


class DashboardOut(BaseModel):
    board: BoardOut | None = None
    allBoards: bool = False
    metrics: DashboardMetricsOut
    items: list[ChangeRequestOut]
    totalShown: int
    totalZniShown: int = 0
    totalErrorsShown: int = 0
    availableStatuses: list[str] = Field(default_factory=list)
    availableQuarters: list[QuarterOptionOut] = Field(default_factory=list)
    availableCustomers: list[str] = Field(
        default_factory=list,
        description="Уникальные заказчики (ФИО) для фильтра customer",
    )
    availableTagGroups: list[TagFilterGroupOut] = Field(default_factory=list)
    actualPeriodEditableStatuses: list[str] = Field(
        default_factory=list,
        description="Статусы, в которых можно править «Фактическая дата месяц/квартал»",
    )


class ProductZniOut(BaseModel):
    id: str
    number: str
    title: str
    url: str | None = None
    status: str | None = None
    boardCode: str | None = None
    boardName: str | None = None


class ProductOut(BaseModel):
    id: str
    number: str
    title: str
    url: str | None = None
    status: str | None = None
    projectOwner: str | None = None
    boardCode: str | None = None
    boardName: str | None = None
    tags: list[str] = Field(default_factory=list)
    zniCount: int = 0
    zniItems: list[ProductZniOut] = Field(default_factory=list)


class ProductsOut(BaseModel):
    items: list[ProductOut]
    totalShown: int


class ProductStatusPriorityRangeOut(BaseModel):
    rangeFrom: int
    rangeTo: int


class ProductStatusSheetOut(BaseModel):
    gid: str
    name: str
    columns: list[str]
    rows: list[dict[str, str]]
    totalShown: int
    projects: list[str] = Field(default_factory=list)
    projectPriorityRanges: dict[str, ProductStatusPriorityRangeOut] = Field(
        default_factory=dict,
        description="Проект координации → допустимый диапазон чисел для «Приоритет»",
    )
    editingLocked: bool = False
    editingLockedAt: str | None = None
    editingUnlockedAt: str | None = None
    readOnly: bool = False


class ProductStatusAttachmentOut(BaseModel):
    id: int
    filename: str
    contentType: str | None = None
    sizeBytes: int = 0
    uploadedBy: str | None = None
    createdAt: str | None = None
    downloadUrl: str


class ProductStatusOfficeEditingLockIn(BaseModel):
    locked: bool
    notify: bool = True


class OfficePenaltyAdjustIn(BaseModel):
    delta: int = Field(..., ge=-10000, le=10000)


class OfficePenaltyOut(BaseModel):
    gid: str
    name: str
    points: int


class OfficeRafflePlaceOut(BaseModel):
    place: int
    gid: str
    name: str
    points: int
    members: list[str] = Field(default_factory=list)


class OfficeRaffleOut(BaseModel):
    places: list[OfficeRafflePlaceOut]


class OfficeRaffleMailOut(BaseModel):
    sent: int
    failed: int


class ProductStatusOfficeMemberOut(BaseModel):
    employeeId: int
    fullName: str
    email: str | None = None


class ProductStatusScheduleSlotOut(BaseModel):
    weekday: int
    time: str


class ProductStatusOfficeAccessOut(BaseModel):
    gid: str
    name: str
    autoLockEnabled: bool
    lock: ProductStatusScheduleSlotOut
    unlock: ProductStatusScheduleSlotOut
    skipLockUntil: str | None = None
    members: list[ProductStatusOfficeMemberOut] = Field(default_factory=list)


class ProductStatusOfficeAccessIn(BaseModel):
    autoLockEnabled: bool
    employeeIds: list[int] = Field(default_factory=list)
    lock: ProductStatusScheduleSlotOut
    unlock: ProductStatusScheduleSlotOut
    skipLockUntil: str | None = None


class ProductStatusOfficeProjectOut(BaseModel):
    id: int
    name: str
    sortOrder: int
    rangeFrom: int
    rangeTo: int
    isActive: bool = True


class ProductStatusOfficeProjectIn(BaseModel):
    id: int | None = None
    name: str = Field(..., min_length=1)
    sortOrder: int = 0
    rangeFrom: int = Field(..., ge=1)
    rangeTo: int = Field(..., ge=1)
    isActive: bool = True


class ProductStatusOfficeProjectsOut(BaseModel):
    gid: str
    name: str
    projects: list[ProductStatusOfficeProjectOut] = Field(default_factory=list)


class ProductStatusOfficeProjectsIn(BaseModel):
    projects: list[ProductStatusOfficeProjectIn] = Field(default_factory=list)


class ProductStatusScheduleOut(BaseModel):
    reminder: ProductStatusScheduleSlotOut


class ProductStatusB2BOut(BaseModel):
    title: str
    sourceUrl: str | None = None
    presentationReferenceUrl: str | None = None
    sheets: list[ProductStatusSheetOut]


class ProductStatusCellUpdate(BaseModel):
    gid: str
    rowIndex: int = Field(ge=0, description="0 — заголовок, 1+ — данные")
    columnIndex: int = Field(ge=0)
    value: str = ""
    column: str | None = None
    expectedValue: str | None = Field(
        default=None,
        description="Значение ячейки на момент начала правки (для защиты от перезаписи чужих изменений)",
    )
    rowId: int | None = Field(
        default=None,
        ge=1,
        description="Стабильный id строки в БД; предпочтительнее rowIndex",
    )


class ProductStatusRowDelete(BaseModel):
    gid: str
    rowId: int = Field(ge=1)


class ProductStatusSheetRowOrder(BaseModel):
    gid: str
    rowIds: list[int] = Field(default_factory=list, min_length=1)


class ProductStatusSaveIn(BaseModel):
    updates: list[ProductStatusCellUpdate] = Field(
        default_factory=list,
        max_length=50_000,
    )
    deletedRows: list[ProductStatusRowDelete] = Field(default_factory=list)
    rowOrder: list[ProductStatusSheetRowOrder] = Field(default_factory=list)


class ProductStatusHistoryEntryOut(BaseModel):
    id: int
    rowId: int | None = None
    officeName: str
    action: str
    fieldName: str | None = None
    oldValue: str | None = None
    newValue: str | None = None
    changedBy: str | None = None
    changedAt: str


class ProductStatusHistoryOut(BaseModel):
    items: list[ProductStatusHistoryEntryOut] = Field(default_factory=list)


class ProductStatusSnapshotOut(BaseModel):
    id: int
    rowCount: int
    changedBy: str | None = None
    createdAt: str


class ProductStatusSnapshotsOut(BaseModel):
    items: list[ProductStatusSnapshotOut] = Field(default_factory=list)


class TaskLookupIn(BaseModel):
    numbers: list[str] = Field(default_factory=list, max_length=200)


class TaskLookupOut(BaseModel):
    items: list[ChangeRequestOut] = Field(default_factory=list)


class BusinessValueUpdateIn(BaseModel):
    value: int | None = Field(
        default=None,
        ge=1,
        description="Целое число; null — очистить поле в TFS",
    )


class RoadmapPriorityUpdateIn(BaseModel):
    priority: Literal["red", "yellow", "green"] | None = Field(
        default=None,
        description="Приоритет колбаски на Планы: red — обязательно, yellow — средний, green — можно пропустить; null — сброс",
    )


class RoadmapCommentUpdateIn(BaseModel):
    comment: str | None = Field(
        default=None,
        max_length=500,
        description="Локальный комментарий колбаски Планы (не в TFS); null или пустая строка — сброс",
    )


class DigitalPlanOut(BaseModel):
    planTag: str
    periodFrom: date
    periodTo: date
    items: list[ChangeRequestOut]
    totalShown: int


class DigitalPlanUcUpdateIn(BaseModel):
    hasUc: bool | None = Field(
        default=None,
        description="UC есть (true) / нет (false); null — сброс",
    )


class EctAcceptanceUpdateIn(BaseModel):
    ectAcceptance: str | None = Field(
        default=None,
        description="Приемка ЕЦТ: одно из «С приемкой ЕЦТ», «не требуется», «Анализ»; null вместе с clearManual — сброс к TFS",
    )
    clearManual: bool = Field(
        default=False,
        description="Сбросить ручную правку и снова показывать значение из TFS",
    )


class ZniCategoryOut(BaseModel):
    id: int
    name: str
    sortOrder: int
    isActive: bool


class ZniExternalDataUpdateIn(BaseModel):
    priority: str | None = Field(default=None, max_length=255, description="Приоритет (внешний)")
    commercialEffect: str | None = Field(default=None, max_length=4000, description="Коммерческий эффект")
    actualPeriod: str | None = Field(
        default=None,
        max_length=128,
        description="Фактическая дата месяц/квартал",
    )
    desiredDate: date | None = Field(default=None, description="Желаемая дата")
    comment: str | None = Field(default=None, max_length=4000, description="Комментарий")
    planQuarter: str | None = Field(
        default=None,
        max_length=16,
        description="Заявленный квартал, YYYY-Qn",
    )
    categoryId: int | None = Field(default=None, description="Категория (zni_category.id)")


class SyncRunOut(BaseModel):
    id: int
    status: str
    recordsFetched: int | None = None
    recordsUpserted: int | None = None
    errorMessage: str | None = None
    progressMessage: str | None = None
    startedAt: datetime
    finishedAt: datetime | None = None
