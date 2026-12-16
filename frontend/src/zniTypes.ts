export type LinkedError = {
  id: string
  title: string
  url?: string | null
  status?: string | null
}

export type LinkedProduct = {
  id: string
  title: string
  url?: string | null
}

export type LinkedEnvironment = {
  key: string
  label: string
  zniId: string
  status?: string | null
  boardColumn?: string | null
  url?: string | null
}

export type RoadmapPriority = 'red' | 'yellow' | 'green'

export type ChangeRequest = {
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
  product?: LinkedProduct | null
  businessGoal?: string | null
  businessValue?: number | null
  roadmapPriority?: RoadmapPriority | null
  roadmapComment?: string | null
  ectResourceReservation?: boolean
  ectAcceptance?: string | null
  ectAcceptanceManual?: boolean
  ectAcceptanceTfs?: string | null
  hasUc?: boolean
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
}

export type TaskLookupResponse = {
  items: ChangeRequest[]
}
