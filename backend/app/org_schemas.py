from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class OrgChartPersonOut(BaseModel):
    employeeId: int
    publicId: str
    fullName: str
    position: str | None = None
    email: str | None = None
    photoUrl: str | None = None
    teamRole: str | None = None
    isHead: bool = False


class OrgChartNodeOut(BaseModel):
    memberId: int | None = None
    person: OrgChartPersonOut
    children: list["OrgChartNodeOut"] = Field(default_factory=list)


class DepartmentBlockOut(BaseModel):
    departmentId: int
    departmentName: str
    headEmployeeId: int | None = None
    roots: list[OrgChartNodeOut] = Field(default_factory=list)
    nestedDepartments: list["DepartmentBlockOut"] = Field(default_factory=list)


DepartmentBlockOut.model_rebuild()


class OrgChartOut(BaseModel):
    organizationHead: OrgChartNodeOut | None = None
    departments: list[DepartmentBlockOut] = Field(default_factory=list)
    standaloneRoots: list[OrgChartNodeOut] = Field(default_factory=list)
    departmentTree: list[OrgChartNodeOut] = Field(default_factory=list)


class OrgChartLayoutNodeOut(BaseModel):
    id: str
    kind: Literal["employee", "department"]
    refId: int
    parentNodeId: str | None = None
    x: float
    y: float
    width: float = 180
    height: float = 220


class OrgChartLayoutEdgeOut(BaseModel):
    id: str
    fromNodeId: str
    toNodeId: str
    fromAnchor: Literal["top", "bottom"] = "bottom"
    toAnchor: Literal["top", "bottom"] = "top"
    manual: bool = True
    points: list[dict[str, float]] = Field(default_factory=list)


class OrgChartLayoutDataOut(BaseModel):
    nodes: list[OrgChartLayoutNodeOut] = Field(default_factory=list)
    edges: list[OrgChartLayoutEdgeOut] = Field(default_factory=list)


class OrgChartLayoutOut(BaseModel):
    scope: Literal["company", "department"]
    departmentId: int | None = None
    layout: OrgChartLayoutDataOut = Field(default_factory=OrgChartLayoutDataOut)


class OrgChartLayoutNodeIn(OrgChartLayoutNodeOut):
    pass


class OrgChartLayoutEdgeIn(OrgChartLayoutEdgeOut):
    pass


class OrgChartLayoutDataIn(BaseModel):
    nodes: list[OrgChartLayoutNodeIn] = Field(default_factory=list)
    edges: list[OrgChartLayoutEdgeIn] = Field(default_factory=list)


class OrgChartLayoutIn(BaseModel):
    layout: OrgChartLayoutDataIn = Field(default_factory=OrgChartLayoutDataIn)


class JobPositionOut(BaseModel):
    id: int
    name: str
    sortOrder: int
    isActive: bool


class JobPositionIn(BaseModel):
    name: str
    sortOrder: int = 0
    isActive: bool = True


class TeamRoleOut(BaseModel):
    id: int
    name: str
    sortOrder: int
    isActive: bool


class TeamRoleIn(BaseModel):
    name: str
    sortOrder: int = 0
    isActive: bool = True


class ExpertiseDirectionOut(BaseModel):
    id: int
    name: str
    description: str | None = None
    sortOrder: int
    isActive: bool


class ExpertiseDirectionIn(BaseModel):
    name: str
    description: str | None = None
    sortOrder: int = 0
    isActive: bool = True


class EmployeeExpertiseOut(BaseModel):
    id: int
    directionId: int
    directionName: str
    level: str | None = None


class EmployeeExpertiseIn(BaseModel):
    expertiseDirectionId: int
    level: str | None = None


class OrgUserBriefOut(BaseModel):
    id: int
    email: str
    role: Literal["user", "admin", "superadmin"]
    status: Literal["active", "inactive", "deleted"]
    voiceOnly: bool = False
    voiceAdmin: bool = False
    canExportZni: bool = False
    planningAccess: bool = False
    mustChangePassword: bool = False
    allowedPageKeys: list[str] = Field(default_factory=list)


class AppPageOut(BaseModel):
    pageKey: str
    label: str
    sortOrder: int
    isActive: bool


class EmployeeDepartmentBriefOut(BaseModel):
    departmentId: int
    departmentName: str


class EmployeeOut(BaseModel):
    id: int
    publicId: str
    fullName: str
    email: str | None = None
    positionId: int | None = None
    position: str | None = None
    managerId: int | None = None
    managerName: str | None = None
    managerPublicId: str | None = None
    photoUrl: str | None = None
    dailyWorkHours: Decimal
    annualLeaveDays: int = 28
    isActive: bool
    isOrganizationHead: bool
    hideFromPyramid: bool = False
    allowedPageKeys: list[str] = Field(default_factory=list)
    vacationOverlapEmployeeIds: list[int] = Field(
        default_factory=list,
        description="Сотрудники, с которыми запрещено пересечение отпусков",
    )
    user: OrgUserBriefOut | None = None
    expertises: list[EmployeeExpertiseOut] = Field(default_factory=list)
    departments: list[EmployeeDepartmentBriefOut] = Field(default_factory=list)


class EmployeeBriefOut(BaseModel):
    id: int
    publicId: str
    fullName: str
    position: str | None = None


class EmployeeDepartmentMembershipOut(BaseModel):
    departmentId: int
    departmentName: str
    teamRoleName: str | None = None
    displayPosition: str | None = None
    managerName: str | None = None
    displayEmail: str | None = None


class EmployeeHeadedDepartmentOut(BaseModel):
    id: int
    name: str


class EmployeeDetailOut(EmployeeOut):
    subordinates: list[EmployeeBriefOut] = Field(default_factory=list)
    departments: list[EmployeeDepartmentMembershipOut] = Field(default_factory=list)
    headedDepartments: list[EmployeeHeadedDepartmentOut] = Field(default_factory=list)


class EmployeeIn(BaseModel):
    fullName: str
    email: str | None = None
    positionId: int | None = None
    managerId: int | None = None
    dailyWorkHours: Decimal = Decimal("8")
    annualLeaveDays: int = 28
    isActive: bool = True
    isOrganizationHead: bool = False
    hideFromPyramid: bool = False
    allowedPageKeys: list[str] = Field(default_factory=list)
    createUserAccount: bool = False
    userPassword: str | None = None
    userMustChangePassword: bool = True
    userIsAdmin: bool = False
    userVoiceOnly: bool = False
    userVoiceAdmin: bool = False
    userCanExportZni: bool = False
    userPlanningAccess: bool = False
    departmentIds: list[int] = Field(default_factory=list)
    vacationOverlapEmployeeIds: list[int] | None = Field(
        default=None,
        description="С кем нельзя пересекать отпуск; null — не менять при создании без поля",
    )


class EmployeeUpdateIn(BaseModel):
    fullName: str | None = None
    email: str | None = None
    positionId: int | None = None
    managerId: int | None = None
    dailyWorkHours: Decimal | None = None
    annualLeaveDays: int | None = None
    isActive: bool | None = None
    isOrganizationHead: bool | None = None
    hideFromPyramid: bool | None = None
    allowedPageKeys: list[str] | None = None
    userIsAdmin: bool | None = None
    userVoiceOnly: bool | None = None
    userVoiceAdmin: bool | None = None
    userCanExportZni: bool | None = None
    userPlanningAccess: bool | None = None
    userPassword: str | None = None
    userMustChangePassword: bool | None = None
    departmentIds: list[int] | None = None
    vacationOverlapEmployeeIds: list[int] | None = Field(
        default=None,
        description="С кем нельзя пересекать отпуск; null — не менять",
    )


class DepartmentOut(BaseModel):
    id: int
    name: str
    description: str | None = None
    headEmployeeId: int | None = None
    headEmployeeName: str | None = None
    sortOrder: int
    isActive: bool
    memberCount: int = 0


class DepartmentIn(BaseModel):
    name: str
    description: str | None = None
    headEmployeeId: int | None = None
    sortOrder: int = 0
    isActive: bool = True


class DepartmentMemberOut(BaseModel):
    id: int
    departmentId: int
    employeeId: int
    employeePublicId: str
    employeeName: str
    teamRoleId: int | None = None
    teamRoleName: str | None = None
    position: str | None = None
    displayPosition: str | None = None
    managerId: int | None = None
    managerName: str | None = None
    email: str | None = None
    displayEmail: str | None = None
    sortOrder: int
    photoUrl: str | None = None


class DepartmentMemberIn(BaseModel):
    employeeId: int
    teamRoleId: int | None = None
    position: str | None = None
    managerId: int | None = None
    email: str | None = None
    sortOrder: int = 0


class DepartmentMemberUpdateIn(BaseModel):
    teamRoleId: int | None = None
    position: str | None = None
    managerId: int | None = None
    email: str | None = None
    sortOrder: int | None = None


class ProfileOut(BaseModel):
    email: str
    role: Literal["user", "admin", "superadmin", "full", "roadmap"]
    employee: EmployeeOut | None = None


class ProfileUpdateIn(BaseModel):
    fullName: str


class PasswordChangeIn(BaseModel):
    currentPassword: str
    newPassword: str
    newPasswordRepeat: str


class OrgUserOut(BaseModel):
    id: int
    email: str
    role: Literal["user", "admin", "superadmin"]
    status: Literal["active", "inactive", "deleted"]
    voiceOnly: bool = False
    voiceAdmin: bool = False
    mustChangePassword: bool = False
    employeeId: int | None = None
    employeeName: str | None = None


class OrgUserIn(BaseModel):
    email: str
    password: str
    isAdmin: bool = False
    voiceOnly: bool = False
    voiceAdmin: bool = False
    mustChangePassword: bool = True
    status: Literal["active", "inactive"] = "active"


class OrgUserUpdateIn(BaseModel):
    email: str | None = None
    password: str | None = None
    mustChangePassword: bool | None = None
    isAdmin: bool | None = None
    voiceOnly: bool | None = None
    voiceAdmin: bool | None = None
    status: Literal["active", "inactive", "deleted"] | None = None


class SelectOptionOut(BaseModel):
    id: int
    name: str


class EmployeeOptionOut(BaseModel):
    id: int
    publicId: str
    name: str


TimeOffKind = Literal["vacation", "dayoff", "sick_leave", "business_trip"]
EditableTimeOffKind = Literal["vacation", "dayoff", "sick_leave", "business_trip", "erase"]


class VacationEmployeeOut(BaseModel):
    id: int
    publicId: str
    fullName: str
    departmentName: str | None = None
    position: str | None = None
    managerId: int | None = None
    photoUrl: str | None = None
    canEdit: bool
    isSelf: bool = False
    annualLeaveDays: int = 28
    usedLeaveDays: int = 0
    remainingLeaveDays: int = 28
    planningWarnings: list[str] = Field(default_factory=list)
    planningErrors: list[str] = Field(default_factory=list)


class VacationTimeOffDayOut(BaseModel):
    employeeId: int
    day: str
    kind: TimeOffKind


class OfficeDayOut(BaseModel):
    employeeId: int
    day: str


class VacationScheduleOut(BaseModel):
    year: int
    departmentId: int | None = None
    actorEmployeeId: int | None = None
    planningUnlocked: bool = False
    nextYearEditable: bool = False
    isSuperAdmin: bool = False
    employees: list[VacationEmployeeOut] = Field(default_factory=list)
    timeOffDays: list[VacationTimeOffDayOut] = Field(default_factory=list)


class VacationRangeIn(BaseModel):
    employeeRef: str
    fromDay: str
    toDay: str
    kind: EditableTimeOffKind


class VacationRangeOut(BaseModel):
    affectedDays: int
    usedLeaveDays: int = 0
    remainingLeaveDays: int = 0
    annualLeaveDays: int = 28
    chargeableDaysInRange: int = 0
    planningWarnings: list[str] = Field(default_factory=list)
    planningErrors: list[str] = Field(default_factory=list)


class VacationPlanningUnlockIn(BaseModel):
    year: int
    unlocked: bool = True


class VacationPlanningUnlockOut(BaseModel):
    year: int
    planningUnlocked: bool
    unlockedAt: str | None = None


class WorkspacePlaceOut(BaseModel):
    id: int
    name: str
    sortOrder: int
    isActive: bool


class WorkspacePlaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    sortOrder: int = 0
    isActive: bool = True


class WorkspacePlaceUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    sortOrder: int | None = None
    isActive: bool | None = None


class WorkspaceBookingCellOut(BaseModel):
    placeId: int
    day: str
    employeeId: int
    employeeName: str
    isSelf: bool = False
    canRelease: bool = False


class WorkspaceBookingScheduleOut(BaseModel):
    year: int
    month: int | None = None
    actorEmployeeId: int | None = None
    isAdmin: bool = False
    places: list[WorkspacePlaceOut] = Field(default_factory=list)
    bookings: list[WorkspaceBookingCellOut] = Field(default_factory=list)
    employees: list[VacationEmployeeOut] = Field(default_factory=list)
    timeOffDays: list[VacationTimeOffDayOut] = Field(default_factory=list)


class WorkspacePresenceCellOut(BaseModel):
    employeeId: int
    day: str
    placeId: int
    placeName: str


class WorkspaceOfficePresenceOut(BaseModel):
    year: int
    month: int | None = None
    employees: list[VacationEmployeeOut] = Field(default_factory=list)
    presence: list[WorkspacePresenceCellOut] = Field(default_factory=list)
    officeDays: list[OfficeDayOut] = Field(default_factory=list)
    timeOffDays: list[VacationTimeOffDayOut] = Field(default_factory=list)


WorkspaceBookingAction = Literal["book", "release"]


class WorkspaceBookingToggleIn(BaseModel):
    placeId: int
    day: str
    action: WorkspaceBookingAction
    employeeRef: str | None = None


class WorkspaceBookingToggleOut(BaseModel):
    action: WorkspaceBookingAction
    booked: bool
    employeeId: int | None = None
    notice: str | None = None


class OfficeDayRangeIn(BaseModel):
    fromDay: str
    toDay: str
    present: bool


class OfficeDayRangeOut(BaseModel):
    affectedDays: int


OrgChartNodeOut.model_rebuild()
