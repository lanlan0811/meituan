import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface SelectProps {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  ariaLabel: string
  id?: string
  className?: string
  placeholder?: string
  disabled?: boolean
  /** 菜单最小宽度；长门店名可以比触发器更宽 */
  menuMinWidth?: number
}

interface MenuPosition extends CSSProperties {
  left: number
  width: number
  maxHeight: number
  top?: number
  bottom?: number
}

/**
 * 单选用下拉（listbox）：
 * - 原生 <select> 的弹出层由操作系统绘制，无法跟设计系统统一，所以自己画；
 * - 菜单 portal 到 body + position:fixed，避免被侧栏/表格的 overflow 裁掉；
 * - 键盘：↑↓ Home End 移动、Enter/Space 选择、Esc 关闭、Tab 关闭并回到触发器。
 */
export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  id,
  className,
  placeholder = '请选择',
  disabled = false,
  menuMinWidth = 220,
}: SelectProps) {
  const reactId = useId().replace(/:/g, '')
  const triggerId = id ?? `select-${reactId}`
  const menuId = `${triggerId}-menu`
  const [open, setOpen] = useState(false)
  const [style, setStyle] = useState<MenuPosition | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selectedIndex = options.findIndex((option) => option.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined

  const updatePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const padding = 8
    const width = Math.min(
      Math.max(rect.width, menuMinWidth),
      Math.max(160, window.innerWidth - padding * 2),
    )
    const left = Math.min(
      Math.max(padding, rect.left),
      Math.max(padding, window.innerWidth - width - padding),
    )
    const spaceBelow = window.innerHeight - rect.bottom - padding
    const spaceAbove = rect.top - padding
    // 下面放不下且上面更宽裕时向上展开；高度不够就滚动
    const openAbove = spaceBelow < 220 && spaceAbove > spaceBelow
    setStyle({
      position: 'fixed',
      left,
      width,
      maxHeight: Math.max(120, Math.min(320, openAbove ? spaceAbove : spaceBelow)),
      ...(openAbove
        ? { bottom: window.innerHeight - rect.top + 4 }
        : { top: rect.bottom + 4 }),
    })
  }, [menuMinWidth])

  const close = useCallback((focusTrigger = false) => {
    setOpen(false)
    if (focusTrigger) window.requestAnimationFrame(() => triggerRef.current?.focus())
  }, [])

  // 先算好位置再打开：菜单首帧就带 fixed 坐标，layout effect 才能把焦点放到选项上
  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return
    updatePosition()
    setOpen(true)
  }, [disabled, options.length, updatePosition])

  useLayoutEffect(() => {
    if (!open || options.length === 0) return
    updatePosition()
    const target = selectedIndex >= 0 ? selectedIndex : 0
    const frame = window.requestAnimationFrame(() => {
      optionRefs.current[target]?.focus()
      optionRefs.current[target]?.scrollIntoView({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, options.length, selectedIndex, updatePosition])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(true)
    }
    const onScroll = (event: Event) => {
      // 菜单内部滚动不关闭；页面/侧栏滚动时关闭，避免固定定位的菜单和触发器错位
      if (menuRef.current?.contains(event.target as Node)) return
      close()
    }
    const onResize = () => close()
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, close])

  const choose = (option: SelectOption) => {
    if (option.disabled) return
    onChange(option.value)
    close(true)
  }

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled || open) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openMenu()
    }
  }

  const onOptionKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close(true)
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      close(true)
      return
    }
    let next = -1
    if (event.key === 'ArrowDown') next = (index + 1) % options.length
    else if (event.key === 'ArrowUp') next = (index - 1 + options.length) % options.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = options.length - 1
    if (next >= 0) {
      event.preventDefault()
      optionRefs.current[next]?.focus()
    }
  }

  const label = selected?.label ?? placeholder
  const menu =
    open && options.length > 0 && style
      ? createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="listbox"
            aria-label={ariaLabel}
            className="ts-i-dropdown__menu ms-select__menu"
            style={style}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value
              return (
                <button
                  key={option.value === '' ? '__all__' : option.value}
                  ref={(element) => {
                    optionRefs.current[index] = element
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  data-value={option.value}
                  className="ts-i-dropdown__item ms-select__option"
                  onClick={() => choose(option)}
                  onKeyDown={(event) => onOptionKeyDown(event, index)}
                >
                  <span className="ms-select__option-label">{option.label}</span>
                  <svg
                    className="ms-select__check"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12.5l4.5 4.5L19 7" />
                  </svg>
                </button>
              )
            })}
          </div>,
          document.body,
        )
      : null

  return (
    <>
      <div
        ref={rootRef}
        className={`ts-i-dropdown ms-select${open ? ' ts-i-dropdown--open' : ''}${
          className ? ` ${className}` : ''
        }`}
      >
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          className="ts-select ms-select__trigger"
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          disabled={disabled}
          data-value={value}
          title={label}
          onClick={() => (open ? close(true) : openMenu())}
          onKeyDown={onTriggerKeyDown}
        >
          <span className={`ms-select__value${selected ? '' : ' ms-select__value--placeholder'}`}>
            {label}
          </span>
          <svg
            className="ms-select__chevron"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </div>
      {menu}
    </>
  )
}
