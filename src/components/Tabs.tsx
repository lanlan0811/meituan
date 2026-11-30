import type { KeyboardEvent } from 'react'

interface TabItem<T extends string> {
  value: T
  label: string
}

interface TabsProps<T extends string> {
  value: T
  tabs: ReadonlyArray<TabItem<T>>
  onChange: (value: T) => void
  ariaLabel: string
}

export function Tabs<T extends string>({ value, tabs, onChange, ariaLabel }: TabsProps<T>) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const index = tabs.findIndex((tab) => tab.value === value)
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const next = tabs[(index + delta + tabs.length) % tabs.length]
    if (next) onChange(next.value)
  }

  return (
    <div className="ts-tabs" role="tablist" aria-label={ariaLabel} onKeyDown={onKeyDown}>
      {tabs.map((tab) => {
        const active = tab.value === value
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={active ? 'ts-tab ts-tab--active' : 'ts-tab'}
            onClick={() => onChange(tab.value)}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}
