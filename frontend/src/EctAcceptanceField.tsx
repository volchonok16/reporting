export const ECT_ACCEPTANCE_VALUES = [
  'С приемкой ЕЦТ',
  'не требуется',
  'Анализ',
] as const

type EctAcceptanceFieldProps = {
  itemNumber: string
  value: string | null
  manual: boolean
  tfsValue: string | null
  disabled?: boolean
  saving?: boolean
  onChange: (value: string) => void
  onReset?: () => void
}

export function EctAcceptanceField({
  itemNumber,
  value,
  manual,
  tfsValue,
  disabled = false,
  saving = false,
  onChange,
  onReset,
}: EctAcceptanceFieldProps) {
  const selectId = `zni-ect-acceptance-${itemNumber}`
  const diverged = manual && (value || '') !== (tfsValue || '')
  const tfsLabel = tfsValue || 'пусто'
  const title = diverged
    ? `Ваше значение сохранено. В TFS: ${tfsLabel}. Можно сбросить к значению из TFS.`
    : `Из TFS: ${tfsLabel}`

  return (
    <div
      className={`zni-ect-acceptance${diverged ? ' zni-ect-acceptance-manual' : ''}`}
      title={title}
    >
      <select
        id={selectId}
        className="zni-ect-acceptance-select"
        value={value || ''}
        disabled={disabled || saving}
        aria-label="Приемка ЕЦТ"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          const next = event.target.value
          if (!next || next === value) return
          onChange(next)
        }}
      >
        {!value ? <option value="">—</option> : null}
        {ECT_ACCEPTANCE_VALUES.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      {diverged && onReset ? (
        <button
          type="button"
          className="zni-ect-acceptance-reset"
          disabled={disabled || saving}
          title="Сбросить к значению из TFS"
          aria-label="Сбросить Приемка ЕЦТ к TFS"
          onClick={(event) => {
            event.stopPropagation()
            onReset()
          }}
        >
          TFS
        </button>
      ) : null}
    </div>
  )
}
