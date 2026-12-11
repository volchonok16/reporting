type EctAcceptanceFieldProps = {
  itemNumber: string
  value: boolean
  manual: boolean
  tfsValue: boolean
  disabled?: boolean
  saving?: boolean
  onChange: (value: boolean) => void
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
  const tfsLabel = tfsValue ? 'Да' : 'Нет'
  const title = manual
    ? `Изменено вручную. В TFS: ${tfsLabel}. Можно сбросить к значению из TFS.`
    : `Из TFS: ${tfsLabel}`

  return (
    <div
      className={`zni-ect-acceptance${manual ? ' zni-ect-acceptance-manual' : ''}`}
      title={title}
    >
      <select
        id={selectId}
        className="zni-ect-acceptance-select"
        value={value ? 'yes' : 'no'}
        disabled={disabled || saving}
        aria-label="Приемка ЕЦТ"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          const next = event.target.value === 'yes'
          if (next !== value || !manual) onChange(next)
        }}
      >
        <option value="no">Нет</option>
        <option value="yes">Да</option>
      </select>
      {manual && onReset ? (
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
