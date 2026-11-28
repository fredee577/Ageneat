import { createScrollbarLayer } from './scrollbar-layer'
import { useEffect, type RefObject } from 'react'
import { OverlayScrollbars, type OverlayScrollbars as ScrollbarInstance } from 'overlayscrollbars'
import 'overlayscrollbars/styles/overlayscrollbars.css'

const scrollSelectors = [
  '[data-custom-scrollbar]', '[data-scrollbar-preview]', '.home-sidebar', '.home-guide__nav', '.home-guide__content', '.guide-code pre', '.guide-table-scroll',
  '.projects-list', '.project-sessions', '.projects-overview-summary', '.projects-hidden-list',
  '.project-agent-step', '.project-preview__groups', '.resource-list__items', '.list-container',
  '.modal__body', '.project-write-preview', '.project-write-preview pre', '.tag-picker__tags',
  '.resource-list__tags', '.settings-content', '.agents-sidebar', '.agents-details', '.agents-content',
  '.library-actions', '.library-browser__list', '.library-detail', '.missing-plugin-dialog__names',
  '.agent-discovery-panel', '.scan-report', '.execution-result-table', '.new-instruction-options',
  '.modal-instruction-write-confirm', '.done-summary-table', '.modal-scan-detail', '.modal-organize-issues', '.component-gallery',
  '.resource-preview-card', '.field-error', '.cm-scroller', '.skill-import-sources', '.skill-import-table-scroll',
].join(', ')

// 全局接管共享组件及页面的现有滚动节点，不搬动内容或修改 padding。 / Enhance shared and page viewports globally without moving content or changing padding.
export function PageScrollbars({ enabled, root }: { enabled: boolean; root?: RefObject<HTMLElement | null> }) {
  useEffect(() => {
    if (!enabled) return
    const instances = new Map<HTMLElement, { instance: ScrollbarInstance; position: string; overlay: ReturnType<typeof createScrollbarLayer> }>()
    let frame = 0
    const refresh = () => {
      frame = 0
      const roots = root ? (root.current ? [root.current] : []) : [document.body]
      // 内嵌编辑器接管滚动后释放外层实例，避免保留旧覆盖层。 / Release outer instances when nested editors take ownership of scrolling.
      const candidates = new Set(roots.flatMap(root => [root, ...root.querySelectorAll<HTMLElement>(scrollSelectors)]).filter(element => element.getAttribute('data-scrollbar-disabled') !== 'true'))
      for (const [element, entry] of instances) {
        if (!element.isConnected || !candidates.has(element)) { entry.instance.destroy(); entry.overlay.destroy(); element.style.position = entry.position; instances.delete(element) }
        else {
          // 异步列表从占位内容切换后，必须重算滚动范围而不只是覆盖层坐标。 / Recalculate scroll metrics after async content replaces placeholders.
          entry.instance.update(true)
          entry.overlay.update()
        }
      }
      for (const element of candidates) {
        if (!element.matches(scrollSelectors) || instances.has(element) || element.closest('[aria-busy="true"]') || (!root && element.closest('[data-scrollbar-scope]'))) continue
        const style = getComputedStyle(element)
        const x = /auto|scroll/.test(style.overflowX)
        const y = /auto|scroll/.test(style.overflowY)
        if (!x && !y) continue
        const position = element.style.position
        if (style.position !== 'static') element.style.position = style.position
        let instance: ScrollbarInstance | undefined
        const overlay = createScrollbarLayer(element, () => instance?.update(true))
        instance = OverlayScrollbars({ target: element, elements: { viewport: element, padding: false, content: false }, scrollbars: { slot: overlay.layer } }, {
          overflow: { x: x ? 'scroll' : 'hidden', y: y ? 'scroll' : 'hidden' },
          scrollbars: { theme: 'ageneat-scrollbars', autoHide: 'scroll', autoHideDelay: 600, autoHideSuspend: false },
        }, { updated: () => overlay.update() })
        overlay.update()
        instances.set(element, { instance, position, overlay })
      }
    }
    // 响应式布局可能在缩放后才出现滚动容器。 / Responsive layouts can introduce scrollable viewports on resize.
    const scheduleRefresh = () => { if (!frame) frame = requestAnimationFrame(refresh) }
    const observer = new MutationObserver(records => {
      // 忽略滚动条自身更新，避免触发重复扫描。 / Ignore scrollbar-owned mutations to avoid repeated scans.
      const relevant = records.some(record => {
        const target = record.target instanceof Element ? record.target : record.target.parentElement
        if (target?.closest('.scrollbar-layer, .os-size-observer, .os-trinsic-observer')) return false
        if (target?.closest(scrollSelectors)) return true
        if (record.type === 'attributes') {
          const target = record.target
          return target instanceof Element && !target.closest('.scrollbar-layer') && (target.matches(scrollSelectors) || !!target.querySelector(scrollSelectors))
        }
        return [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && !node.matches('.os-scrollbar, .scrollbar-layer') && !node.closest('.scrollbar-layer') && (node.matches(scrollSelectors) || node.querySelector(scrollSelectors)))
      })
      if (!relevant) return
      scheduleRefresh()
    })
    observer.observe(root?.current ?? document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-busy', 'data-scrollbar-disabled'] })
    window.addEventListener('resize', scheduleRefresh)
    refresh()
    return () => { window.removeEventListener('resize', scheduleRefresh); observer.disconnect(); cancelAnimationFrame(frame); instances.forEach(({ instance, position, overlay }, element) => { instance.destroy(); overlay.destroy(); element.style.position = position }) }
  }, [enabled, root])
  return null
}
