# 弹窗样式

所有弹窗复用 `Modal` 的结构。需要确认操作、焦点管理和 Escape 关闭时，使用 `ActionDialog`。默认点击遮罩可关闭；忙碌时禁止关闭，关闭仍走业务提供的回调。

## 层级

- `.modal`：遮罩之外的基础容器、标题、正文、底部操作区。
- `.modal--standard`：普通弹窗布局，也是 `ActionDialog` 的默认样式。
- `.modal--notice`：保留原提示类弹窗的紧凑字号及布局，供恢复确认和操作错误提示共用。
- `.modal-delete`：放在 `ActionDialog.className`，统一删除标题颜色、列表间距和默认宽度。
- `.modal-<业务名称>`：页面专用覆盖，仅维护必要尺寸和内容布局。

基础样式统一放在 `components.css`。页面 CSS 不重新定义公共弹窗字号、按钮尺寸和基础间距。

`ActionDialog.className` 位于外层；`modalClassName` 位于内部 `.modal` 容器。两者不能混用。

## 复用边界

- 删除按钮使用 `Button variant="danger"`，取消按钮使用 `secondary`。
- Project、Library、Plugin scan 和 API 槽位移除使用 `.modal-delete`。
- `.modal-api-form` 是 Add API key 和 API key config 的共用布局，不代表某个页面。
- `.modal-import-*` 是导入与扫描的共用控件；`.resource-delete-*` 是资源删除清单样式。
- 普通弹窗不再使用旧的 `.modal-preset`，错误提示不再借用初始化页面样式。
- 组件预览与交互验证统一在 Component Gallery；演示不执行真实删除。
