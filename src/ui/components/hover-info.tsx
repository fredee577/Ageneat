import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export type HoverInfoVariant = 'black' | 'white'
export type HoverInfoDirection = 'top' | 'right' | 'bottom' | 'left'

export interface HoverInfoProps {
  children: ReactNode
  fitViewport?: boolean
  content: ReactNode
  // 触发区域与定位锚点可分离。 / Allow a separate positioning anchor.
  anchorRef?: RefObject<HTMLElement | null>
  direction?: HoverInfoDirection
  variant?: HoverInfoVariant
  // 默认支持聚焦提示；可关闭以避免弹窗自动聚焦触发。 / Focus hints are enabled by default; disable for modal autofocus.
  showOnFocus?: boolean
}

export function HoverInfo({ children, content, direction = 'top', variant = 'black', showOnFocus = true, anchorRef, fitViewport = false }: HoverInfoProps) {
  const contentRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [position, setPosition] = useState<CSSProperties | null>(null)
  const updatePosition = useCallback(() => {
    const bounds = (anchorRef?.current ?? triggerRef.current)?.getBoundingClientRect()
    if (!bounds) return
    if (direction === 'top') setPosition({ left: bounds.left + bounds.width / 2, top: bounds.top - 7 })
    if (direction === 'right') setPosition({ left: bounds.right + 7, top: bounds.top + bounds.height / 2 })
    if (direction === 'bottom') setPosition({ left: bounds.left + bounds.width / 2, top: bounds.bottom + 7 })
    if (direction === 'left') setPosition({ left: bounds.left - 7, top: bounds.top + bounds.height / 2 })
  }, [direction, anchorRef])
  useLayoutEffect(() => {
    if (!fitViewport || !visible || !position) return
    const bounds = contentRef.current?.getBoundingClientRect()
    if (!bounds) return
    if (bounds.width > window.innerWidth - 24) {
      if (bounds.left !== 12) setPosition(current => current ? { ...current, left: Number(current.left) + 12 - bounds.left } : current)
      return
    }
    const shift = bounds.left < 12 ? 12 - bounds.left : bounds.right > window.innerWidth - 12 ? window.innerWidth - 12 - bounds.right : 0
    if (shift) setPosition(current => current ? { ...current, left: Number(current.left) + shift } : current)
  }, [fitViewport, visible, position])
  const show = () => { updatePosition(); setVisible(true) }

  useEffect(() => {
    if (!visible) return
    const reposition = () => updatePosition()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [updatePosition, visible])

  return <span className={`hover-info hover-info--${variant}`} ref={triggerRef} onBlur={() => setVisible(false)} onFocus={showOnFocus ? show : undefined} onMouseEnter={show} onMouseLeave={() => setVisible(false)}>
    {children}
    {visible && position && typeof document !== 'undefined' && createPortal(
      <div ref={contentRef} className={`hover-info__content hover-info__content--${variant}`} data-direction={direction} role="tooltip" style={position}>{content}</div>,
      document.body,
    )}
  </span>
}
