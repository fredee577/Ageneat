// 滑块与视口作为兄弟节点，避免依赖 JS 反向抵消原生滚动。 / Keep bars beside the viewport to avoid JS counter-scrolling.
export function createScrollbarLayer(viewport: HTMLElement, onViewportResize?: () => void) {
  const layer = document.createElement('div')
  layer.className = 'scrollbar-layer'
  const editor = viewport.matches('.cm-scroller') ? viewport.closest<HTMLElement>('.instruction-editor') : null
  if (editor) layer.classList.add('scrollbar-layer--instruction')
  // 避开 CodeMirror 的内容裁剪，仅将纵向轨道移入外层留白。 / Escape content clipping and move only the vertical bar into editor padding.
  ;(editor ?? viewport.parentElement!).append(layer)
  let frame = 0
  let viewportSize = `${viewport.clientWidth}:${viewport.clientHeight}`
  const update = () => {
    frame = 0
    if (!viewport.isConnected || !layer.isConnected) return
    const rect = viewport.getBoundingClientRect()
    const style = getComputedStyle(viewport)
    const parent = layer.offsetParent as HTMLElement | null
    const parentRect = parent?.getBoundingClientRect()
    const scaleX = parent && parent.offsetWidth ? parentRect!.width / parent.offsetWidth : 1
    const scaleY = parent && parent.offsetHeight ? parentRect!.height / parent.offsetHeight : 1
    const xScale = scaleX || 1
    const yScale = scaleY || 1
    let left = rect.left + viewport.clientLeft * xScale
    let top = rect.top + viewport.clientTop * yScale
    let right = left + viewport.clientWidth * xScale
    let bottom = top + viewport.clientHeight * yScale
    const corners: { top: number; bottom: number; right: number; topRadius: number; bottomRadius: number }[] = []
    const radius = (value: string) => Number.parseFloat(value) || 0
    corners.push({ top, bottom, right, topRadius: radius(style.borderTopRightRadius), bottomRadius: radius(style.borderBottomRightRadius) })
    // 使用实际可见交集，避免兄弟覆盖层绕过外层裁剪。 / Intersect clipping ancestors so sibling overlays stay inside visible bounds.
    for (let ancestor: HTMLElement | null = viewport.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const ancestorStyle = getComputedStyle(ancestor)
      const clipsX = /^(auto|scroll|hidden|clip)$/.test(ancestorStyle.overflowX)
      const clipsY = /^(auto|scroll|hidden|clip)$/.test(ancestorStyle.overflowY)
      if (!clipsX && !clipsY) continue
      const bounds = ancestor.getBoundingClientRect()
      const clipLeft = bounds.left + ancestor.clientLeft * xScale
      const clipTop = bounds.top + ancestor.clientTop * yScale
      const clipRight = clipLeft + ancestor.clientWidth * xScale
      const clipBottom = clipTop + ancestor.clientHeight * yScale
      if (clipsX) { left = Math.max(left, clipLeft); right = Math.min(right, clipRight) }
      if (clipsY) { top = Math.max(top, clipTop); bottom = Math.min(bottom, clipBottom) }
      corners.push({ top: clipTop, bottom: clipBottom, right: clipRight, topRadius: radius(ancestorStyle.borderTopRightRadius), bottomRadius: radius(ancestorStyle.borderBottomRightRadius) })
    }
    let topGap = 7
    let bottomGap = 7
    for (const corner of corners) {
      const distance = Math.max(0, (corner.right - right) / xScale + 3)
      // 根据圆角与右侧间距留出轨道空间，不靠裁切滑块实现圆角。 / Inset the track around corners instead of clipping the thumb.
      const clearance = (r: number) => distance >= r ? 0 : r - Math.sqrt(Math.max(0, 2 * r * distance - distance * distance)) + 2
      topGap = Math.max(topGap, clearance(corner.topRadius) - (top - corner.top) / yScale)
      bottomGap = Math.max(bottomGap, clearance(corner.bottomRadius) - (corner.bottom - bottom) / yScale)
    }
    Object.assign(layer.style, {
      left: `${parentRect ? (left - parentRect.left) / xScale + parent!.scrollLeft - parent!.clientLeft : left + window.scrollX}px`,
      top: `${parentRect ? (top - parentRect.top) / yScale + parent!.scrollTop - parent!.clientTop : top + window.scrollY}px`,
      width: `${Math.max(0, right - left) / xScale}px`, height: `${Math.max(0, bottom - top) / yScale}px`,
      // 覆盖层保持矩形，圆角避让由轨道统一处理。 / Keep the overlay rectangular; track insets handle rounded boundaries.
      borderRadius: '0px',
      zIndex: String(Math.max(2, Number.parseInt(style.zIndex, 10) || 0)),
      visibility: viewport.getClientRects().length && right > left && bottom > top ? 'visible' : 'hidden',
    })
    layer.style.setProperty('--scrollbar-top-inset', `${Math.ceil(topGap)}px`)
    layer.style.setProperty('--scrollbar-bottom-inset', `${Math.ceil(bottomGap)}px`)
    if (editor) layer.style.setProperty('--editor-scrollbar-offset', getComputedStyle(editor).paddingRight)
    const nextSize = `${viewport.clientWidth}:${viewport.clientHeight}`
    if (nextSize !== viewportSize) {
      viewportSize = nextSize
      // 最大化动画完成测量后同步滚动范围，避免仅移动轨道。 / Refresh scroll metrics after resizing, not just track geometry.
      onViewportResize?.()
    }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
  const onScroll = (event: Event) => {
    // 自身滚动不重新测量位置；仅跟随外层容器移动。 / Only ancestor scrolling requires repositioning, never the viewport's own scroll.
    if (event.target !== viewport && event.target instanceof Element && event.target.contains(viewport)) schedule()
  }
  const observer = new ResizeObserver(schedule)
  observer.observe(viewport)
  if (viewport.parentElement) {
    for (let ancestor: HTMLElement | null = viewport.parentElement; ancestor; ancestor = ancestor.parentElement) observer.observe(ancestor)
    // 标题变高会移动列表，即使列表尺寸不变也要重新定位。 / Header resizing can move a viewport without resizing it.
    for (const sibling of viewport.parentElement.children) {
      if (sibling !== viewport && sibling !== layer && !sibling.classList.contains('scrollbar-layer')) observer.observe(sibling)
    }
  }
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', schedule)
  update()
  return { layer, update: schedule, destroy: () => {
    observer.disconnect(); cancelAnimationFrame(frame)
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', schedule)
    layer.remove()
  } }
}
