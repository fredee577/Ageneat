# Inter 本地字体

- 版本：Inter 4.1，官方仓库 `rsms/inter` 的 `v4.1` 标签。
- 字体来源：https://github.com/rsms/inter/blob/v4.1/docs/font-files/InterVariable.woff2
- 授权来源：https://github.com/rsms/inter/blob/v4.1/LICENSE.txt
- 文件 `inter-variable.woff2` 为未经修改的官方正体可变字体，字重范围 100–900。
- 授权文件原文保留于 `license.txt`，随应用一同分发。

字体通过 `src/styles/index.css` 的 `@font-face` 本地加载，构建时由 Vite 将本目录复制到产物，无需联网或用户安装字体。当前只覆盖 Inter 支持的字符；中文仍使用系统回退字体。
